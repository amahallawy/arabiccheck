"""Trains the slips network on the sentences that encode.py wrote.

    python train.py --steps 63000 --seed 1 --workers 2 --out .cache/run1
    python train.py --steps 63000 --seed 1 --workers 2 --out .cache/run1 --resume
    python train.py --steps 90000 --seed 2 --start .cache/run1/model.pt --added-layers 2 --out .cache/run2

Every 6,000 steps the run is saved in <out> (the last two checkpoints are kept) and scored on the last
4,000 sentences, which are never trained on. At the end <out> also holds model.pt (the weights) and
run.json (settings, steps, seconds, scores, the weights' SHA-256 and library versions). --stop-at
saves and leaves early; --resume takes the same other options and the same data, and carries on.

--start begins from a finished run's model.pt instead of bert-mini-arabic, at half the peak rates, and
--added-layers puts new layers after its own; at first they change nothing.

The seed fixes the first weights, the batches and the slips, and the held-out sentences are always
slipped the same way. A resumed run goes on with the same weights, optimiser, step and random states,
but draws new batches from where it stopped, so it isn't identical to a run that never stopped. On a
graphics card even two uninterrupted runs differ a little.
"""

import argparse
import hashlib
import json
import math
import os
import random
import sys
import time
from dataclasses import asdict, dataclass
from pathlib import Path
from typing import Iterator, NamedTuple

import numpy as np
import safetensors
import torch
from torch.nn import functional as F
from torch.utils.data import DataLoader, IterableDataset, get_worker_info

from model import LETTER_COLUMNS, Slips
from text import LETTERS, Pieces, letter_ids, slip

HERE = Path(__file__).resolve().parent
DATA = HERE / ".cache" / "data"
BERT = HERE.parent / "deep-check" / ".cache" / "bert-mini-arabic"

PRETRAINED_RATE, NEW_RATE = 3e-4, 1e-3
START_SHARE = 0.5  # of those rates, for the weights of a finished run (--start)
ADDED_RATE = 3e-4
WEIGHT_DECAY = 0.01
MAX_GRADIENT_NORM = 1.0
FLOOR = 0.02  # the lowest the rate falls, as a share of its peak

# How many letters of a sentence's words are slipped: (share of sentences, lowest rate, highest rate).
SLIP_RATES = ((0.25, 0.0, 0.0), (0.40, 0.02, 0.15), (0.35, 0.15, 0.5))
SLIPPED_WEIGHT = 3.0
CLEAN_SHARE = 0.3  # of the correct words, each weighing 1 / CLEAN_SHARE
WORD_TASK_WEIGHT = 0.1
WORD_TASK_CLEAN_SHARE = 0.08

POOL = 1500  # sentences drawn at a time, sorted by length to keep padding small
DEV_SEED = 7
FALSE_ALARMS = (0.5, 1, 3)  # per 1,000 correct words
CHECK_EVERY = 20  # steps between looks at the loss: each one waits for the graphics card
LOG_EVERY = 500


@dataclass(frozen=True)
class Settings:
    """What a run is made of. A checkpoint can only be resumed with the same values."""

    steps: int = 63_000
    seed: int = 1
    workers: int = 2
    batch_words: int = 6000  # the most words in a batch, padding included
    held_out: int = 4000  # sentences at the end of the text
    warmup: int = 1000
    checkpoint_every: int = 6000
    start: str = ""  # SHA-256 of the finished run's model.pt this one begins from
    added_layers: int = 0


class Batch(NamedTuple):
    """Sentences side by side, padded with 0. All but the first three are one value per word."""

    letters: torch.Tensor  # [B, W, 16], as typed: with the slips
    pieces: torch.Tensor  # [B, W, 5], as typed
    targets: torch.Tensor  # [B, W, 16], the right letters
    checkable: torch.Tensor
    slipped: torch.Tensor
    first_piece: torch.Tensor  # of the right word
    single_piece: torch.Tensor  # the right word is one piece


class Sentences(IterableDataset):
    """Batches of slipped sentences: endless random ones, or the held-out ones once.

    It holds only paths and numbers, so it is cheap to send to a worker; each worker opens the
    arrays itself. `start` is the step the run is at, so a resumed run doesn't repeat its batches.
    """

    def __init__(
        self, data: Path, vocab: Path, seed: int, batch_words: int, held_out: int,
        start: int = 0, dev: bool = False,
    ) -> None:
        super().__init__()
        self.data, self.vocab = data, vocab
        self.seed, self.batch_words, self.held_out = seed, batch_words, held_out
        self.start, self.dev = start, dev

    def __iter__(self) -> Iterator[Batch]:
        def array(name: str) -> np.ndarray:
            return np.load(self.data / f"{name}.npy", mmap_mode="r")

        corpus, offsets = array("corpus"), array("offsets")
        letters, pieces, checkable = array("letters"), array("pieces"), array("checkable")
        word_pieces = Pieces(self.vocab)
        sentences = len(offsets) - 1
        first_held_out = sentences - self.held_out
        if first_held_out <= 0:
            raise ValueError(f"{sentences} sentences are too few when {self.held_out} are held out")
        worker = get_worker_info()
        name = f"held out {DEV_SEED}" if self.dev else f"{self.seed} {self.start} {worker.id if worker else 0}"
        rng = random.Random(name)

        while True:
            if self.dev:
                pool = np.arange(first_held_out, sentences)
            else:
                pool = np.array([rng.randrange(first_held_out) for _ in range(POOL)])
            lengths = offsets[pool + 1] - offsets[pool]
            order = np.argsort(lengths, kind="stable")
            groups: list[list[int]] = [[]]
            for sentence, length in zip(pool[order].tolist(), lengths[order].tolist()):
                if groups[-1] and (len(groups[-1]) + 1) * length > self.batch_words:
                    groups.append([])
                groups[-1].append(sentence)
            rng.shuffle(groups)
            for group in groups:
                ids = [corpus[offsets[i] : offsets[i + 1]] for i in group]
                yield _make_batch(ids, letters, pieces, checkable, word_pieces, rng)
            if self.dev:
                return


def _make_batch(
    sentences: list[np.ndarray], letters: np.ndarray, pieces: np.ndarray, checkable: np.ndarray,
    word_pieces: Pieces, rng: random.Random,
) -> Batch:
    """Pads the sentences' word ids into arrays and slips some of the checkable words."""
    width = max(map(len, sentences))
    ids = np.zeros((len(sentences), width), np.int64)
    present = np.zeros((len(sentences), width), bool)
    for row, words in enumerate(sentences):
        ids[row, : len(words)] = words
        present[row, : len(words)] = True

    targets = letters[ids].astype(np.int64) * present[..., None]
    typed = targets.copy()
    typed_pieces = pieces[ids].astype(np.int64) * present[..., None]
    first_piece = typed_pieces[..., 0].copy()
    single_piece = (typed_pieces[..., 1] == 0) & present
    can_slip = checkable[ids] & present
    slipped = np.zeros_like(present)

    shares, lowest, highest = zip(*SLIP_RATES)
    for row in range(len(sentences)):
        kind = rng.choices(range(len(shares)), weights=shares)[0]
        rate = rng.uniform(lowest[kind], highest[kind])
        if not rate:
            continue
        for column in np.flatnonzero(can_slip[row]):
            if rng.random() >= rate:
                continue
            # A checkable word is all Arabic letters, so its ids spell it.
            word = "".join(LETTERS[i - 1] for i in targets[row, column].tolist() if i)
            other = slip(word, rng)
            if other == word:
                continue
            slipped[row, column] = True
            typed[row, column, : len(other)] = letter_ids(other)
            found = word_pieces.ids(other)
            typed_pieces[row, column] = 0
            typed_pieces[row, column, : len(found)] = found

    arrays = (typed, typed_pieces, targets, can_slip, slipped, first_piece, single_piece)
    return Batch(*map(torch.from_numpy, arrays))


def batches(data: Path, vocab: Path, settings: Settings, start: int = 0, dev: bool = False,
            pin: bool = False) -> DataLoader:
    """The training batches from step `start` on, or (dev) the held-out ones."""
    dataset = Sentences(data, vocab, settings.seed, settings.batch_words, settings.held_out, start, dev)
    workers = 0 if dev else settings.workers
    return DataLoader(
        dataset, batch_size=None, num_workers=workers, pin_memory=pin,
        prefetch_factor=8 if workers else None,
    )


def lr_scale(step: int, steps: int, warmup: int) -> float:
    """The share of the peak rate at a step: a linear warm-up times a cosine fall to FLOOR."""
    cosine = 0.5 * (1 + math.cos(math.pi * step / steps))
    return min(1.0, (step + 1) / warmup) * max(FLOOR, cosine)


def training_loss(model: Slips, batch: Batch) -> tuple[torch.Tensor, torch.Tensor]:
    """The letter loss and the word-prediction loss of one batch.

    All slipped words and a sample of the correct ones are scored, weighted so that each correct word
    counts once on average and each slipped word three times. The side task predicts the right word's
    piece, for words of one piece only.
    """
    words, letter_states = model.states(batch.letters, batch.pieces)

    def sampled(share: float) -> torch.Tensor:
        return batch.slipped | (torch.rand(batch.slipped.shape, device=batch.slipped.device) < share)

    scored = batch.checkable & sampled(CLEAN_SHARE)
    logits = model.letter_logits(words[scored], letter_states[scored])
    targets = batch.targets[scored]
    per_word = F.cross_entropy(
        logits.reshape(-1, LETTER_COLUMNS), targets.reshape(-1), ignore_index=0, reduction="none"
    ).reshape(targets.shape).sum(-1)
    weights = torch.where(batch.slipped[scored], SLIPPED_WEIGHT, 1 / CLEAN_SHARE)
    letter_loss = (per_word * weights).sum() / weights.sum().clamp(min=1)

    guessed = batch.single_piece & sampled(WORD_TASK_CLEAN_SHARE)
    if not guessed.any():
        return letter_loss, letter_loss.new_zeros(())
    return letter_loss, F.cross_entropy(model.word_logits(words[guessed]), batch.first_piece[guessed])


def total_loss(letter_loss: torch.Tensor, word_loss: torch.Tensor) -> torch.Tensor:
    """What a step lowers: the letter loss, with a little of the side task."""
    return letter_loss + WORD_TASK_WEIGHT * word_loss


def shares_fixed(
    score: torch.Tensor, correct: torch.Tensor, slipped: torch.Tensor, changed: torch.Tensor
) -> dict[float, dict[str, float]]:
    """For each false-alarm rate, the lead needed to keep to it and what it then does to slips.

    One value per checkable word: `score` is how much likelier the likeliest letters are than the
    typed ones, `changed` whether they differ from the typed ones, `correct` whether they are right.
    `fixed` and `wrong` are shares of the slipped words.
    """
    clean = ~slipped
    false_alarms = score[clean & changed].sort(descending=True).values
    found = {}
    for rate in FALSE_ALARMS:
        allowed = int(rate / 1000 * int(clean.sum()))
        threshold = float(false_alarms[allowed]) if allowed < len(false_alarms) else 0.0
        flagged = slipped & (score > threshold)
        total = max(int(slipped.sum()), 1)
        found[rate] = {
            "fixed": int((flagged & correct).sum()) / total,
            "wrong": int((flagged & ~correct & changed).sum()) / total,
            "threshold": threshold,
        }
    return found


def evaluate(model: Slips, data: Path, vocab: Path, settings: Settings) -> dict[float, dict[str, float]]:
    """Scores the model on the held-out sentences, slipped the same way every time (see shares_fixed)."""
    device = next(model.parameters()).device
    was_training = model.training
    model.eval()
    found: list[torch.Tensor] = []
    with torch.no_grad():
        for batch in batches(data, vocab, settings, dev=True):
            batch = Batch(*(t.to(device) for t in batch))
            logprobs = model(batch.letters, batch.pieces)[batch.checkable]
            typed, targets = batch.letters[batch.checkable], batch.targets[batch.checkable]
            letter = typed > 0
            best = logprobs.argmax(-1) * letter
            of_typed = logprobs.gather(-1, typed.unsqueeze(-1)).squeeze(-1)
            found.append(torch.stack([
                ((logprobs.amax(-1) - of_typed) * letter).sum(-1),
                (best == targets).all(-1).float(),
                batch.slipped[batch.checkable].float(),
                (best != typed).any(-1).float(),
            ]).cpu())
    model.train(was_training)
    score, correct, slipped, changed = torch.cat(found, 1)
    return shares_fixed(score, correct.bool(), slipped.bool(), changed.bool())


def _describe(scores: dict[float, dict[str, float]]) -> str:
    return " | ".join(
        f"fa {rate}/1k: fixed {100 * s['fixed']:.1f}% wrong {100 * s['wrong']:.1f}% lead {s['threshold']:.1f}"
        for rate, s in scores.items()
    )


def _replace(path: Path, write) -> None:
    """Writes beside `path` and renames over it, so a half-written file never takes its place.

    The new file is flushed to disk first: otherwise a power cut could leave the name on an empty file.
    """
    partial = path.with_name(path.name + ".tmp")
    write(partial)
    with open(partial, "r+b") as f:
        os.fsync(f.fileno())
    os.replace(partial, path)


def _save_checkpoint(out: Path, model: Slips, optimiser: torch.optim.Optimizer, settings: Settings,
                     step: int, seconds: float, data_counts: dict[str, int]) -> None:
    device = next(model.parameters()).device
    state = {
        "model": model.state_dict(),
        "optimizer": optimiser.state_dict(),
        "step": step,
        "seconds": seconds,
        "torch_rng": torch.get_rng_state(),
        "cuda_rng": torch.cuda.get_rng_state() if device.type == "cuda" else None,
        "settings": asdict(settings),
        "data": data_counts,
    }
    _replace(out / f"checkpoint-{step:06d}.pt", lambda path: torch.save(state, path))
    for old in sorted(out.glob("checkpoint-*.pt"))[:-2]:
        old.unlink()


def _count(data: Path) -> dict[str, int]:
    """How much text the data folder holds: enough to tell another folder or extraction apart."""

    def rows(name: str) -> int:
        return len(np.load(data / f"{name}.npy", mmap_mode="r"))

    return {"sentences": rows("offsets") - 1, "tokens": rows("corpus"), "words": rows("letters")}


def _last_checkpoint(out: Path, settings: Settings, data_counts: dict[str, int], resume: bool) -> dict | None:
    """The checkpoint to carry on from, or None for a new run. Exits rather than lose or mix runs."""
    found = sorted(out.glob("checkpoint-*.pt"))
    if not resume:
        if found:
            sys.exit(f"{out} already holds a run: add --resume to carry on with it, or use another folder")
        return None
    if not found:
        sys.exit(f"there is no checkpoint in {out} to resume")
    state = torch.load(found[-1], map_location="cpu", weights_only=True)
    now = asdict(settings)
    then = {**asdict(Settings()), **state["settings"]}  # settings added since have their default
    differ = [f"{k} was {v}, is {now.get(k)}" for k, v in then.items() if now.get(k) != v]
    if differ:
        sys.exit(f"--resume needs the same settings: {', '.join(differ)}")
    if "data" not in state:  # saved before checkpoints held the counts
        print(f"note: {found[-1].name} doesn't say which data it was trained on; not checked", flush=True)
    elif state["data"] != data_counts:
        differ = [f"{k} were {v}, are {data_counts[k]}" for k, v in state["data"].items() if data_counts[k] != v]
        sys.exit(f"--resume found other data: {', '.join(differ)}")
    return state


def file_sha256(path: Path) -> str:
    with open(path, "rb") as f:
        return hashlib.file_digest(f, "sha256").hexdigest()


def _rate_groups(model: Slips, started: bool) -> list[dict]:
    """The parameters with their peak rates: slower for what is already trained."""
    pretrained, added = model.pretrained_parameters(), list(model.added.parameters())
    known = {id(p) for p in (*pretrained, *added)}
    share = START_SHARE if started else 1.0
    groups = [
        {"params": pretrained, "peak": PRETRAINED_RATE * share},
        {"params": [p for p in model.parameters() if id(p) not in known], "peak": NEW_RATE * share},
    ]
    return [*groups, {"params": added, "peak": ADDED_RATE}] if added else groups


def _write_results(out: Path, model: Slips, settings: Settings, seconds: float,
                   scores: dict[float, dict[str, float]], peak_bytes: int) -> None:
    weights = {name: t.cpu() for name, t in model.state_dict().items()}
    _replace(out / "model.pt", lambda path: torch.save(weights, path))
    sha256 = file_sha256(out / "model.pt")
    run = {
        "settings": asdict(settings),
        "steps": settings.steps,
        "seconds": round(seconds),
        "held_out": {str(rate): s for rate, s in scores.items()},
        "sha256": sha256,
        "peak_gpu_bytes": peak_bytes,
        "versions": {
            "python": sys.version.split()[0],
            "torch": torch.__version__,
            "numpy": np.__version__,
            "safetensors": safetensors.__version__,
        },
    }
    _replace(out / "run.json", lambda path: path.write_text(json.dumps(run, indent=2), encoding="utf-8"))


def train(
    settings: Settings, data: Path, out: Path, vocab: Path, bert: Path | None,
    resume: bool = False, stop_at: int | None = None, device: str = "cuda", start: Path | None = None,
) -> Slips:
    """Trains up to `stop_at` (or the last step), saving in `out`; see the module's docstring.

    `bert` is bert-mini-arabic's model.safetensors, or None to start from random weights.
    `start` is a finished run's model.pt to begin from instead; settings.start must be its SHA-256.
    """
    if settings.start != (file_sha256(start) if start is not None else ""):
        raise ValueError("settings.start is not the SHA-256 of the weights to start from")
    data_counts = _count(data)
    state = _last_checkpoint(out, settings, data_counts, resume)
    on_card = device == "cuda"
    torch.manual_seed(settings.seed)
    torch.backends.cuda.matmul.allow_tf32 = True
    if start is not None and state is None:
        weights = torch.load(start, map_location="cpu", weights_only=True)
        model = Slips.from_weights(weights, settings.added_layers)
    else:
        model = Slips(settings.added_layers)
        if bert is not None and state is None:
            model.load_bert(bert)
    model.to(device).train()
    groups = _rate_groups(model, started=start is not None)
    # Float32 throughout: in half precision the GTX 1660 gives NaN.
    optimiser = torch.optim.AdamW(groups, lr=NEW_RATE, weight_decay=WEIGHT_DECAY, fused=on_card)
    step, seconds = 0, 0.0
    if state is not None:
        model.load_state_dict(state["model"])
        optimiser.load_state_dict(state["optimizer"])
        torch.set_rng_state(state["torch_rng"])
        if on_card and state["cuda_rng"] is not None:
            torch.cuda.set_rng_state(state["cuda_rng"])
        step, seconds = state["step"], state["seconds"]
        del state
    out.mkdir(parents=True, exist_ok=True)
    print(f"{sum(p.numel() for p in model.parameters()) / 1e6:.1f}M parameters, from step {step}", flush=True)

    end = settings.steps if stop_at is None else min(stop_at, settings.steps)
    losses = torch.zeros(2, device=device)  # letters and words, summed since the last log
    norms = torch.zeros((), device=device)  # gradient norms, likewise: not finite if any one wasn't
    logged_steps, logged_words, logged_seconds = 0, 0, 0.0
    saved = step
    stream = iter(batches(data, vocab, settings, start=step, pin=on_card)) if step < end else None
    clock = None  # starts at the first batch, so starting the workers isn't counted
    while step < end:
        batch = next(stream)
        words = int((batch.letters[..., 0] > 0).sum())
        if clock is None:
            clock = time.perf_counter()
        for group in optimiser.param_groups:
            group["lr"] = group["peak"] * lr_scale(step, settings.steps, settings.warmup)
        batch = Batch(*(t.to(device, non_blocking=True) for t in batch))
        letter_loss, word_loss = training_loss(model, batch)
        total_loss(letter_loss, word_loss).backward()
        norms += torch.nn.utils.clip_grad_norm_(model.parameters(), MAX_GRADIENT_NORM)
        optimiser.step()
        optimiser.zero_grad(set_to_none=True)
        losses += torch.stack([letter_loss.detach(), word_loss.detach()])
        step += 1
        logged_steps += 1
        logged_words += words

        saving = step == end or step % settings.checkpoint_every == 0
        logging = step % LOG_EVERY == 0 or saving
        if not (saving or logging or step % CHECK_EVERY == 0):
            continue
        broken = [name for name, total in (("loss", losses), ("gradient norm", norms))
                  if not torch.isfinite(total).all()]
        if broken:
            raise RuntimeError(
                f"the {' and the '.join(broken)} became NaN or infinite by step {step}; "
                f"the last checkpoint is from step {saved}"
            )
        if not logging:
            continue
        now = time.perf_counter()
        seconds += now - clock
        logged_seconds += now - clock
        letter_mean, word_mean = (losses / logged_steps).tolist()
        print(
            f"step {step}/{settings.steps} loss {letter_mean:.4f} words-loss {word_mean:.3f} "
            f"{logged_words / logged_seconds:.0f} words/s",
            flush=True,
        )
        losses.zero_()
        norms.zero_()
        logged_steps, logged_words, logged_seconds = 0, 0, 0.0
        if saving:
            _save_checkpoint(out, model, optimiser, settings, step, seconds, data_counts)
            saved = step
            if step % settings.checkpoint_every == 0 and step < settings.steps:  # the end is scored below
                print("  held out:", _describe(evaluate(model, data, vocab, settings)), flush=True)
        clock = time.perf_counter()  # saving and scoring don't count as training

    if step == settings.steps:
        scores = evaluate(model, data, vocab, settings)
        peak = torch.cuda.max_memory_reserved() if on_card else 0
        _write_results(out, model, settings, seconds, scores, peak)
        print("final held out:", _describe(scores), flush=True)
    if on_card:
        print(f"peak graphics memory {torch.cuda.max_memory_reserved() / 2**30:.2f} GB", flush=True)
    return model


def main() -> None:
    defaults = Settings()
    parser = argparse.ArgumentParser(description="Trains the slips network.")
    parser.add_argument("--steps", type=int, default=defaults.steps)
    parser.add_argument("--seed", type=int, default=defaults.seed)
    parser.add_argument("--workers", type=int, default=defaults.workers)
    parser.add_argument("--out", type=Path, required=True, help="folder for checkpoints and the model")
    parser.add_argument("--start", type=Path, help="begin from this finished run's model.pt")
    parser.add_argument("--added-layers", type=int, default=0, help="layers after bert-mini's four")
    parser.add_argument("--resume", action="store_true", help="carry on from the last checkpoint")
    parser.add_argument("--stop-at", type=int, help="save and stop at this step, to resume later")
    parser.add_argument("--data", type=Path, default=DATA, help="the folder encode.py wrote")
    args = parser.parse_args()
    settings = Settings(
        steps=args.steps, seed=args.seed, workers=args.workers,
        start=file_sha256(args.start) if args.start else "", added_layers=args.added_layers,
    )
    bert = BERT / "model.safetensors"
    if not bert.is_file() or not (BERT / "vocab.txt").is_file():
        sys.exit(f"{BERT} is incomplete: run training/deep-check/fetch.py")
    train(settings, args.data, args.out, BERT / "vocab.txt", bert, resume=args.resume, stop_at=args.stop_at,
          start=args.start)


if __name__ == "__main__":
    main()
