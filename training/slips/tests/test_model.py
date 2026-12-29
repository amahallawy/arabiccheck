"""Tests for the slips network and its training. They run on the CPU, on made-up text."""

import gzip
import json
import math
import pickle
import random
import shutil
import tempfile
import unittest
from functools import lru_cache
from pathlib import Path

import torch
from safetensors.torch import load_file

from encode import encode
from model import Slips
from text import LETTERS, MAX_LETTERS, MAX_PIECES, is_checkable, tokens
from train import (Settings, Sentences, batches, evaluate, lr_scale, shares_fixed, train,
                   training_loss)

BERT = Path(__file__).resolve().parents[2] / "deep-check" / ".cache" / "bert-mini-arabic"
FEMININE = Path(__file__).resolve().parent / "feminine.json"
TINY = Settings(steps=150, seed=1, workers=0, batch_words=160, held_out=32, warmup=15, checkpoint_every=1000)


def made_up_words(count: int, seed: int) -> list[str]:
    rng = random.Random(seed)
    words: dict[str, None] = {}
    while len(words) < count:
        words["".join(rng.choices(LETTERS, k=rng.randint(3, 6)))] = None
    return list(words)


def made_up_sentences(count: int, words: list[str], seed: int) -> list[str]:
    rng = random.Random(seed)
    return [" ".join(rng.choices(words, k=rng.randint(6, 10))) for _ in range(count)]


def write_data(folder: Path, sentences: list[str]) -> tuple[Path, Path]:
    """Encodes the sentences with encode.py and returns the data folder and the vocabulary."""
    vocab = folder / "vocab.txt"
    vocab.write_text("\n".join(["[PAD]", "[UNK]", *made_up_words(40, 9)]), encoding="utf-8")
    source = folder / "text.txt.gz"
    with gzip.open(source, "wt", encoding="utf-8") as f:
        f.write("".join(s + "\n" for s in sentences))
    encode(source, folder / "data", vocab)
    return folder / "data", vocab


def temporary(case: unittest.TestCase | type[unittest.TestCase]) -> Path:
    folder = tempfile.mkdtemp()
    add = case.addClassCleanup if isinstance(case, type) else case.addCleanup
    add(shutil.rmtree, folder, ignore_errors=True)
    return Path(folder)


def inputs(rows: int = 3, words: int = 12) -> tuple[torch.Tensor, torch.Tensor]:
    """Random letters and pieces, padded: row 0 has 7 words, and every word has 1 to 8 letters."""
    g = torch.Generator().manual_seed(0)
    letters = torch.randint(1, 37, (rows, words, MAX_LETTERS), generator=g)
    lengths = torch.randint(1, 9, (rows, words, 1), generator=g)
    letters *= torch.arange(MAX_LETTERS) < lengths
    pieces = torch.randint(1, 1000, (rows, words, MAX_PIECES), generator=g)
    pieces[..., 2:] = 0
    letters[0, 7:], pieces[0, 7:] = 0, 0
    return letters, pieces


class ModelTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        torch.manual_seed(0)
        cls.model = Slips().eval()

    def test_it_returns_log_probabilities_for_each_letter(self):
        with torch.no_grad():
            out = self.model(*inputs())
        self.assertEqual(out.shape, (3, 12, MAX_LETTERS, 37))
        torch.testing.assert_close(out.exp().sum(-1), torch.ones(3, 12, MAX_LETTERS))

    def test_padding_does_not_change_a_sentence(self):
        letters, pieces = inputs()
        with torch.no_grad():
            alone = self.model(letters[:1, :7], pieces[:1, :7])
            padded = self.model(letters, pieces)[:1, :7]
        torch.testing.assert_close(alone, padded, atol=1e-4, rtol=0)

    def test_the_word_prediction_has_its_own_method(self):
        with torch.no_grad():
            words, _ = self.model.states(*inputs())
            self.assertEqual(self.model.word_logits(words[0]).shape, (12, 32000))


class BertTest(unittest.TestCase):
    def setUp(self):
        if not (BERT / "model.safetensors").exists():
            self.fail(f"{BERT} is missing: run training/deep-check/fetch.py")

    def test_bert_mini_is_loaded(self):
        model = Slips().load_bert(BERT / "model.safetensors")
        weights = load_file(str(BERT / "model.safetensors"))
        for ours, theirs in [
            (model.piece_embedding.weight, "bert.embeddings.word_embeddings.weight"),
            (model.layers[3].output.weight, "bert.encoder.layer.3.output.dense.weight"),
            (model.word_transform.weight, "cls.predictions.transform.dense.weight"),
            (model.word_bias, "cls.predictions.bias"),
        ]:
            torch.testing.assert_close(ours.detach(), weights[theirs].float(), atol=0, rtol=0)

    def test_a_missing_file_names_the_script_that_fetches_it(self):
        with self.assertRaisesRegex(FileNotFoundError, "training/deep-check/fetch.py"):
            Slips().load_bert(BERT / "no-such-file")


class BatchTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        folder = temporary(cls)
        cls.words = made_up_words(60, 1)
        cls.held = made_up_words(20, 2)
        sentences = made_up_sentences(200, cls.words, 3) + made_up_sentences(8, cls.held, 4)
        cls.data, cls.vocab = write_data(folder, [*sentences])
        cls.settings = Settings(seed=1, workers=0, batch_words=200, held_out=8)

    def first_batch(self, seed: int = 1, start: int = 0, dev: bool = False):
        settings = Settings(seed=seed, workers=0, batch_words=200, held_out=8)
        return next(iter(batches(self.data, self.vocab, settings, start=start, dev=dev)))

    def same(self, a, b) -> bool:
        return all(x.shape == y.shape and torch.equal(x, y) for x, y in zip(a, b))

    def test_the_same_seed_gives_the_same_batches(self):
        self.assertTrue(self.same(self.first_batch(seed=1), self.first_batch(seed=1)))

    def test_another_seed_or_start_gives_other_batches(self):
        self.assertFalse(self.same(self.first_batch(seed=1), self.first_batch(seed=2)))
        self.assertFalse(self.same(self.first_batch(start=0), self.first_batch(start=500)))

    def test_slipped_words_differ_from_their_targets(self):
        batch = self.first_batch()
        differs = (batch.letters != batch.targets).any(-1)
        self.assertTrue(batch.slipped.any())
        self.assertTrue(torch.equal(differs, batch.slipped))
        self.assertFalse((batch.slipped & ~batch.checkable).any())
        self.assertLessEqual(batch.letters.shape[0] * batch.letters.shape[1], 200)

    def test_held_out_sentences_are_never_trained_on(self):
        held = {tuple(LETTERS.index(c) + 1 for c in w) for w in self.held}
        stream = iter(batches(self.data, self.vocab, self.settings))
        for _ in range(20):
            for word in next(stream).targets.flatten(0, 1).tolist():
                self.assertNotIn(tuple(i for i in word if i), held)

    def test_the_held_out_sentences_are_slipped_the_same_way_every_time(self):
        self.assertTrue(self.same(self.first_batch(seed=1, dev=True), self.first_batch(seed=2, dev=True)))
        found = list(batches(self.data, self.vocab, self.settings, dev=True))
        self.assertEqual(sum(b.letters.shape[0] for b in found), 8)

    def test_the_dataset_is_small_to_send_to_a_worker(self):
        dataset = Sentences(self.data, self.vocab, seed=1, batch_words=200, held_out=8)
        self.assertLess(len(pickle.dumps(dataset)), 2000)

    def test_too_little_text_is_refused(self):
        with self.assertRaisesRegex(ValueError, "held out"):
            next(iter(Sentences(self.data, self.vocab, seed=1, batch_words=200, held_out=500)))

    def test_the_loss_is_finite_and_reaches_both_heads(self):
        model = Slips()
        letters_loss, word_loss = training_loss(model, self.first_batch())
        (letters_loss + word_loss).backward()
        self.assertTrue(math.isfinite(letters_loss.item()) and math.isfinite(word_loss.item()))
        self.assertIsNotNone(model.letter_out.weight.grad)
        self.assertIsNotNone(model.word_transform.weight.grad)


class ScheduleAndScoreTest(unittest.TestCase):
    def test_the_rate_warms_up_then_falls_to_its_floor(self):
        self.assertAlmostEqual(lr_scale(0, 63_000, 1000), 0.001)
        self.assertAlmostEqual(lr_scale(31_500, 63_000, 1000), 0.5)
        self.assertAlmostEqual(lr_scale(62_999, 63_000, 1000), 0.02)

    def test_the_threshold_allows_the_given_false_alarms(self):
        # 2,000 correct words, three of them changed with leads 9, 5 and 2; four slips.
        score = torch.tensor([9.0, 5.0, 2.0] + [0.0] * 1997 + [10.0, 6.0, 3.0, 8.0])
        changed = score > 0
        slipped = torch.tensor([False] * 2000 + [True] * 4)
        correct = torch.tensor([False] * 2000 + [True, True, True, False])
        found = shares_fixed(score, correct, slipped, changed)
        self.assertEqual([found[r]["threshold"] for r in (0.5, 1, 3)], [5.0, 2.0, 0.0])
        self.assertEqual([found[r]["fixed"] for r in (0.5, 1, 3)], [0.5, 0.75, 0.75])
        self.assertEqual(found[0.5]["wrong"], 0.25)


@lru_cache(maxsize=None)
def tiny_set() -> tuple[Path, Path, Path]:
    """32 made-up sentences, repeated as the held-out ones, so the score is on what was learnt."""
    folder = Path(tempfile.mkdtemp())
    sentences = made_up_sentences(32, made_up_words(50, 5), 6)
    data, vocab = write_data(folder, sentences + sentences)
    return folder, data, vocab


def tearDownModule():
    if tiny_set.cache_info().currsize:
        shutil.rmtree(tiny_set()[0], ignore_errors=True)


def train_tiny() -> Slips:
    folder, data, vocab = tiny_set()
    return train(TINY, data, folder / "learn", vocab, bert=None, device="cpu")


def share_of_slips_fixed(model: Slips) -> float:
    _, data, vocab = tiny_set()
    return evaluate(model, data, vocab, TINY)[0.5]["fixed"]


class TrainingTest(unittest.TestCase):
    def test_it_can_learn_a_tiny_set(self):
        self.assertGreater(share_of_slips_fixed(train_tiny()), 0.9)
        out = tiny_set()[0] / "learn"
        run = json.loads((out / "run.json").read_text(encoding="utf-8"))
        self.assertEqual(run["steps"], TINY.steps)
        self.assertEqual(run["settings"]["batch_words"], 160)
        self.assertEqual(len(run["sha256"]), 64)
        self.assertIn("torch", run["versions"])
        weights = torch.load(out / "model.pt", weights_only=True)
        Slips().load_state_dict(weights)


class CheckpointTest(unittest.TestCase):
    def setUp(self):
        _, self.data, self.vocab = tiny_set()
        self.out = temporary(self) / "run"
        self.settings = Settings(steps=6, seed=1, workers=0, batch_words=40, held_out=4,
                                 warmup=2, checkpoint_every=2)

    def run_training(self, settings: Settings | None = None, **options):
        return train(settings or self.settings, self.data, self.out, self.vocab, bert=None, device="cpu", **options)

    def checkpoints(self) -> list[str]:
        return sorted(p.name for p in self.out.glob("checkpoint*"))

    def test_the_last_two_are_kept_and_a_resumed_run_carries_on(self):
        self.run_training(stop_at=5)
        self.assertEqual(self.checkpoints(), ["checkpoint-000004.pt", "checkpoint-000005.pt"])
        self.assertFalse((self.out / "model.pt").exists())
        self.run_training(resume=True)
        self.assertEqual(self.checkpoints(), ["checkpoint-000005.pt", "checkpoint-000006.pt"])
        state = torch.load(self.out / "checkpoint-000006.pt", weights_only=True)
        self.assertEqual(state["step"], 6)
        self.assertEqual(int(state["optimizer"]["state"][0]["step"]), 6)
        self.assertTrue((self.out / "model.pt").exists())

    def test_resuming_needs_the_same_settings(self):
        self.run_training(stop_at=2)
        other = Settings(**{**vars(self.settings), "steps": 8})
        with self.assertRaisesRegex(SystemExit, "steps"):
            self.run_training(other, resume=True)

    def test_an_earlier_run_is_not_overwritten(self):
        self.run_training(stop_at=2)
        with self.assertRaisesRegex(SystemExit, "--resume"):
            self.run_training()

    def test_resuming_without_a_checkpoint_stops(self):
        with self.assertRaisesRegex(SystemExit, "no checkpoint"):
            self.run_training(resume=True)

    def test_a_loss_that_is_not_a_number_stops_the_run(self):
        self.run_training(stop_at=2)
        path = self.out / "checkpoint-000002.pt"
        state = torch.load(path, weights_only=True)
        state["model"]["letter_out.weight"][:] = math.nan
        torch.save(state, path)
        with self.assertRaisesRegex(RuntimeError, "NaN or infinite"):
            self.run_training(resume=True)
        self.assertEqual(self.checkpoints(), ["checkpoint-000002.pt"])


class FeminineTest(unittest.TestCase):
    def test_every_listed_form_is_a_word_the_model_would_check(self):
        cases = json.loads(FEMININE.read_text(encoding="utf-8"))
        self.assertEqual(len(cases), 7)
        for case in cases:
            words = {t.word for t in tokens(case["sentence"]) if is_checkable(t)}
            self.assertTrue(case["feminine"])
            self.assertLessEqual(set(case["feminine"]), words)


if __name__ == "__main__":
    unittest.main()
