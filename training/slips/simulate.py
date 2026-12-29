"""Measures a slips model on top of today's fast check, on the results fast-check.ts saved.

    python simulate.py <model.onnx> <fast.json> <labels.json> --add N --person N --block N
    python simulate.py <model.onnx> <fast.json> <labels.json> --sweep

The model reads each text once, as typed. A fast-check change it strongly disagrees with is dropped,
and its own suggestions go to the words the fast check left alone.

The sets with marked mistakes are compared with their `expected` text. `news` and `un` have none, so
every change there needs a label in labels.json: `typed|replacement|context` to "false-alarm",
"fix" or "wrong-fix", where context is the change with 10 characters either side, from the text as
given. A set with an unlabelled change gets no figures, only the count of those changes, and neither
does the line for news and un together. `--unlabelled <file.json>` writes them out to be labelled.

news and un count per change, not per word as the sets with expected text do: two false changes in one
word are two false alarms, which is stricter.
"""

import argparse
import json
import re
import sys
from collections.abc import Callable, Iterable, Sequence
from dataclasses import dataclass
from pathlib import Path

import numpy as np

from rules import Levels, adds, best_word, blocks, parts
from text import LETTER_ID, LETTERS, MAX_LETTERS, MAX_PIECES, Pieces, Token, is_checkable, letter_ids, tokens

LABELLED_SETS = frozenset({"news", "un"})  # no marked mistakes: each change needs a label
LABELS = ("fix", "wrong-fix", "false-alarm")
TOGETHER = "news+un"  # the two labelled sets as one: the design limits their false alarms together
_SENTENCE_END = re.compile(r"[.!?؟؛]+(?=\s|$)")
LISTED_SETS = ("news", "un", "ar-clean", "ar-confusables")  # correct text: every change is printed
CONTEXT = 10  # characters either side of a change, in a label's key
THREADS = 6  # leaves the computer usable

HERE = Path(__file__).resolve().parent
VOCAB = HERE.parent / "deep-check" / ".cache" / "bert-mini-arabic" / "vocab.txt"
DICTIONARY = HERE.parents[1] / "apps" / "playground" / "public" / "models" / "ar"

# The log-probabilities of one part's tokens: [tokens, MAX_LETTERS, 37].
Model = Callable[[Sequence[Token]], np.ndarray]
Change = tuple[int, int, str]  # start and end in code points, and the replacement


@dataclass(frozen=True)
class FastChange:
    """A change of the fast check. `logprobs` is set only when it replaces one whole token, letter for letter."""

    start: int
    end: int
    replacement: str
    logprobs: np.ndarray | None


@dataclass(frozen=True)
class Addition:
    """The model's likeliest other word for a word the fast check left alone, before any level."""

    start: int
    end: int
    typed: str
    other: str
    lead: float


@dataclass(frozen=True)
class Analysed:
    """One text with all the rules need from the model, so that levels can be tried without running it again."""

    set_name: str
    text: str
    expected: str
    fast: tuple[FastChange, ...]
    additions: tuple[Addition, ...]
    dictionary: set[str]


@dataclass(frozen=True)
class Shown:
    """A change to report: its label key, and whether it is a fix, a wrong fix, a false alarm or unlabelled."""

    key: str
    verdict: str


@dataclass(frozen=True)
class SetResult:
    """One set's figures. `false_alarms` and `precision` are None while any change is unlabelled."""

    words: int
    errors: int  # for a labelled set, only the mistakes its labels show
    fixed: int
    wrong: int
    false_alarms: int | None
    precision: float | None
    unlabelled: tuple[str, ...]
    changes: tuple[Shown, ...]

    @property
    def false_alarms_per_1000(self) -> float | None:
        """False alarms per 1,000 correct words."""
        correct = self.words - self.errors
        return None if self.false_alarms is None or not correct else 1000 * self.false_alarms / correct


def code_point_changes(text: str, changes: Iterable[Sequence]) -> list[Change]:
    """The checker's changes, whose offsets are UTF-16 code units, with offsets that index a Python string."""
    index: dict[int, int] = {}
    units = 0
    for i, char in enumerate(text):
        index[units] = i
        units += 2 if ord(char) > 0xFFFF else 1
    index[units] = len(text)
    return [(index[start], index[end], replacement) for start, end, replacement in changes]


def _addition(token: Token, logprobs: np.ndarray, dictionary: set[str]) -> Addition | None:
    """The other word the model prefers to a checkable token, or None if it prefers none."""
    likeliest = logprobs[: len(token.word), 1 : len(LETTERS) + 1].argmax(axis=1) + 1
    if likeliest.tolist() == letter_ids(token.word):
        return None  # no other word can have a positive lead, so the search is skipped
    other, lead = best_word(token.word, logprobs, dictionary)
    if other is None or lead <= 0:
        return None
    return Addition(token.start, token.end, token.typed, other, lead)


def analyse(rows: Sequence[dict], model: Model, dictionary: set[str]) -> list[Analysed]:
    """Reads each row of fast.json with the model. Only additions with a lead above 0 are kept."""
    analysed = []
    for row in rows:
        text = row["text"]
        changes = code_point_changes(text, row["changes"])
        fast: dict[Change, FastChange] = {c: FastChange(*c, logprobs=None) for c in changes}
        additions = []
        for part in parts(tokens(text)):
            logprobs = model(part)
            for token, scores in zip(part, logprobs, strict=True):
                over = [c for c in changes if c[0] < token.end and token.start < c[1]]
                if not over:
                    if is_checkable(token) and (addition := _addition(token, scores, dictionary)):
                        additions.append(addition)
                    continue
                for start, end, replacement in over:
                    if (start, end) == (token.start, token.end) and len(replacement) == end - start:
                        fast[start, end, replacement] = FastChange(start, end, replacement, scores.copy())
        analysed.append(
            Analysed(row["set"], text, row["expected"], tuple(fast.values()), tuple(additions), dictionary)
        )
    return analysed


def final_changes(row: Analysed, levels: Levels) -> list[Change]:
    """The changes a user would see, in text order. The levels must be above 0.

    A blocked word gets nothing else: additions never touch a word the fast check changed.
    """
    kept = [
        (c.start, c.end, c.replacement)
        for c in row.fast
        if c.logprobs is None or not blocks(row.text[c.start : c.end], c.replacement, c.logprobs, levels)
    ]
    added = [
        (a.start, a.end, a.other)
        for a in row.additions
        if adds(a.typed, a.other, a.lead, row.dictionary, levels)
    ]
    return sorted(kept + added)


def _key(text: str, change: Change) -> str:
    start, end, replacement = change
    return f"{text[start:end]}|{replacement}|{text[max(0, start - CONTEXT) : end + CONTEXT]}"


def _label(labels: dict[str, str], key: str) -> str | None:
    """The key's label, or None if it has none."""
    if key not in labels:
        return None
    if labels[key] not in LABELS:
        raise ValueError(f"unknown label {labels[key]!r} for {key!r}; use one of {', '.join(LABELS)}")
    return labels[key]


class _Tally:
    """The running counts of one set."""

    def __init__(self) -> None:
        self.words = self.errors = self.fixed = self.wrong = self.false_alarms = 0
        self.unlabelled: list[str] = []
        self.changes: list[Shown] = []

    def count(self, verdict: str) -> None:
        if verdict == "fix":
            self.fixed += 1
        elif verdict == "wrong-fix":
            self.wrong += 1
        elif verdict == "false-alarm":
            self.false_alarms += 1

    def add_labelled(self, row: Analysed, changes: list[Change], labels: dict[str, str]) -> None:
        """Counts a text without marked mistakes: each change is what its label says."""
        self.words += len(row.text.split())
        for change in changes:
            key = _key(row.text, change)
            verdict = _label(labels, key) or "unlabelled"
            if verdict == "unlabelled":
                self.unlabelled.append(key)
            self.count(verdict)
            self.errors += verdict in ("fix", "wrong-fix")
            self.changes.append(Shown(key, verdict))

    def add_expected(self, row: Analysed, changes: list[Change]) -> None:
        """Counts a text word by word against its expected words, as eval/src/score.ts does."""
        spans = [m.span() for m in re.finditer(r"\S+", row.text)]
        expected = row.expected.split()
        if len(spans) != len(expected):
            raise ValueError(f"{row.set_name}: a text has {len(spans)} words but {len(expected)} expected")
        verdicts: dict[Change, str] = {}
        for (start, end), want in zip(spans, expected):
            typed = row.text[start:end]
            over = [c for c in changes if c[0] < end and start < c[1]]
            self.words += 1
            self.errors += typed != want
            if any(c[0] < start or c[1] > end for c in over):
                output = None  # changed across a word boundary: no expected word can match it
            else:
                output = typed
                for a, b, replacement in reversed(over):
                    output = output[: a - start] + replacement + output[b - start :]
            if output == typed:
                continue
            verdict = "false-alarm" if typed == want else "fix" if output == want else "wrong-fix"
            self.count(verdict)
            for change in over:
                verdicts.setdefault(change, verdict)
        self.changes += [Shown(_key(row.text, c), v) for c, v in verdicts.items()]

    def result(self) -> SetResult:
        changed = self.fixed + self.wrong + self.false_alarms
        complete = not self.unlabelled
        return SetResult(
            words=self.words,
            errors=self.errors,
            fixed=self.fixed,
            wrong=self.wrong,
            false_alarms=self.false_alarms if complete else None,
            precision=self.fixed / changed if complete and changed else None,
            unlabelled=tuple(self.unlabelled),
            changes=tuple(self.changes),
        )


def score_analysed(analysed: Sequence[Analysed], labels: dict[str, str], levels: Levels) -> dict[str, SetResult]:
    """Each set's figures at these levels."""
    tallies: dict[str, _Tally] = {}
    for row in analysed:
        tally = tallies.setdefault(row.set_name, _Tally())
        changes = final_changes(row, levels)
        if row.set_name in LABELLED_SETS:
            tally.add_labelled(row, changes, labels)
        else:
            tally.add_expected(row, changes)
    return {name: tally.result() for name, tally in tallies.items()}


def score(
    rows: Sequence[dict], labels: dict[str, str], levels: Levels, model: Model, dictionary: set[str]
) -> dict[str, SetResult]:
    """Each set's figures for the rows of fast.json."""
    return score_analysed(analyse(rows, model, dictionary), labels, levels)


def with_together(results: dict[str, SetResult]) -> dict[str, SetResult]:
    """The results, followed by one for news and un together when both are there."""
    if not LABELLED_SETS <= results.keys():
        return results
    both = [results[name] for name in sorted(LABELLED_SETS)]
    unlabelled = tuple(key for r in both for key in r.unlabelled)
    fixed, wrong = sum(r.fixed for r in both), sum(r.wrong for r in both)
    false_alarms = None if unlabelled else sum(r.false_alarms for r in both)
    changed = 0 if unlabelled else fixed + wrong + false_alarms
    together = SetResult(
        words=sum(r.words for r in both),
        errors=sum(r.errors for r in both),
        fixed=fixed,
        wrong=wrong,
        false_alarms=false_alarms,
        precision=fixed / changed if changed else None,
        unlabelled=unlabelled,
        changes=(),
    )
    return results | {TOGETHER: together}


def _sentence(text: str, start: int, end: int) -> str:
    """The sentence around text[start:end]."""
    ends = [m.end() for m in _SENTENCE_END.finditer(text)]
    first = max((e for e in ends if e <= start), default=0)
    last = min((e for e in ends if e >= end), default=len(text))
    return text[first:last].strip()


def unlabelled_changes(analysed: Sequence[Analysed], labels: dict[str, str], levels: Levels) -> list[dict[str, str]]:
    """The changes to news and un that have no label yet at these levels, one for each key."""
    found: dict[str, dict[str, str]] = {}
    for row in analysed:
        if row.set_name not in LABELLED_SETS:
            continue
        added = {(a.start, a.end, a.other) for a in row.additions}
        for change in final_changes(row, levels):
            start, end, replacement = change
            key = _key(row.text, change)
            if _label(labels, key) or key in found:
                continue
            found[key] = {
                "key": key,
                "set": row.set_name,
                "typed": row.text[start:end],
                "replacement": replacement,
                "by": "model" if change in added else "fast",
                "sentence": _sentence(row.text, start, end),
            }
    return list(found.values())


class OnnxModel:
    """The exported model, run on batches of parts. Every part is read once and remembered."""

    def __init__(self, session, pieces: Pieces, batch: int = 32) -> None:
        self._session = session
        self._pieces = pieces
        self._batch = batch
        # Inputs are fed by position (letters, then pieces): exports name them differently.
        self._inputs = [i.name for i in session.get_inputs()]
        self._read: dict[tuple[str, ...], np.ndarray] = {}

    def prepare(self, found: Iterable[Sequence[Token]]) -> None:
        """Reads all these parts, those of similar length together so that little padding is needed."""
        new = {tuple(t.word for t in part) for part in found} - self._read.keys()
        ordered = sorted(new, key=lambda words: (len(words), words))
        for i in range(0, len(ordered), self._batch):
            self._run(ordered[i : i + self._batch])

    def _run(self, batch: list[tuple[str, ...]]) -> None:
        width = max(map(len, batch))
        letters = np.zeros((len(batch), width, MAX_LETTERS), np.int64)  # all 0: an empty place
        pieces = np.zeros((len(batch), width, MAX_PIECES), np.int64)
        for row, words in enumerate(batch):
            for j, word in enumerate(words):
                found_letters, found_pieces = letter_ids(word), self._pieces.ids(word)
                letters[row, j, : len(found_letters)] = found_letters
                pieces[row, j, : len(found_pieces)] = found_pieces
        logprobs = self._session.run(None, dict(zip(self._inputs, (letters, pieces), strict=True)))[0]
        for row, words in enumerate(batch):
            self._read[words] = logprobs[row, : len(words)].copy()

    def __call__(self, part: Sequence[Token]) -> np.ndarray:
        words = tuple(t.word for t in part)
        if words not in self._read:
            self._run([words])
        return self._read[words]


def load_dictionary(folder: Path) -> set[str]:
    """The valid words of the fast check's model: the lines of vocab.txt that valid.u8 marks with 1."""
    words = (folder / "vocab.txt").read_text(encoding="utf-8").splitlines()
    valid = (folder / "valid.u8").read_bytes()
    if len(words) != len(valid):
        raise ValueError(f"valid.u8 has {len(valid)} entries but vocab.txt has {len(words)} words")
    return {word for word, mark in zip(words, valid) if mark == 1}


def _percent(share: float | None) -> str:
    return "-" if share is None else f"{100 * share:.0f}%"


def _rate(result: SetResult) -> str:
    if result.unlabelled:
        return f"? ({len(result.unlabelled)} unlabelled)"
    rate = result.false_alarms_per_1000
    return "-" if rate is None else f"{rate:.2f}"


def report(results: dict[str, SetResult]) -> None:
    """Prints every set's figures, then every change to correct text."""
    print(f"{'set':16}{'words':>7}{'errors':>7}{'fixed':>7}{'fixed%':>8}{'prec.':>7}{'wrong':>7}{'false':>7}  per 1,000")
    for name, r in with_together(results).items():
        labelled = name in LABELLED_SETS or name == TOGETHER
        share = None if labelled or not r.errors else r.fixed / r.errors
        fixed, wrong, false_alarms = ("-",) * 3 if r.unlabelled else (r.fixed, r.wrong, r.false_alarms)
        print(
            f"{name:16}{r.words:7}{'-' if labelled else r.errors:>7}{fixed:>7}{_percent(share):>8}"
            f"{_percent(r.precision):>7}{wrong:>7}{false_alarms:>7}  {_rate(r)}"
        )
    for name in LISTED_SETS:
        if name in results:
            print(f"\n{name}: {len(results[name].changes)} changes (typed|replacement|context)")
            for change in results[name].changes:
                print(f"  {change.verdict:12} {json.dumps(change.key, ensure_ascii=False)}")


def sweep_levels() -> list[Levels]:
    """Every combination tried: add 3 to 8, person from add to 10, block 4 to 10."""
    return [
        Levels(add, person, block)
        for add in range(3, 9)
        for person in range(add, 11)
        for block in range(4, 11)
    ]


def sweep(analysed: Sequence[Analysed], labels: dict[str, str]) -> None:
    """Prints one line per combination of levels.

    A set with marked mistakes is shown as fixed%, precision and false alarms; a clean one as its false
    alarms; news, un and the two together as false alarms per 1,000 words.
    """
    for levels in sweep_levels():
        cells = []
        for name, r in with_together(score_analysed(analysed, labels, levels)).items():
            if name in LABELLED_SETS or name == TOGETHER:
                cells.append(f"{name} {_rate(r)}")
            elif not r.errors:
                cells.append(f"{name} f{r.false_alarms}")
            else:
                cells.append(f"{name} {_percent(r.fixed / r.errors)} p{_percent(r.precision)} f{r.false_alarms}")
        print(f"add {levels.add} person {levels.person} block {levels.block:2} | " + " | ".join(cells))


def _positive(value: str) -> float:
    number = float(value)
    if not number > 0:
        raise argparse.ArgumentTypeError("a level must be above 0")
    return number


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("model", type=Path)
    parser.add_argument("fast", type=Path)
    parser.add_argument("labels", type=Path)
    parser.add_argument("--add", type=_positive)
    parser.add_argument("--person", type=_positive)
    parser.add_argument("--block", type=_positive)
    parser.add_argument("--sweep", action="store_true")
    parser.add_argument("--unlabelled", type=Path, metavar="FILE.json", help="write the changes to label")
    args = parser.parse_args()
    given = (args.add, args.person, args.block)
    if args.sweep != all(level is None for level in given) or (not args.sweep and None in given):
        parser.error("give either --sweep, or all of --add, --person and --block")
    if args.sweep and args.unlabelled:
        parser.error("--unlabelled needs --add, --person and --block")
    sys.stdout.reconfigure(encoding="utf-8")

    import onnxruntime  # here, so that the tests need neither it nor a model file

    options = onnxruntime.SessionOptions()
    options.intra_op_num_threads = THREADS
    # For files with integer operators (dynamic int8): without this, x64 CPUs can saturate int8 products and
    # score them far worse here than onnxruntime-web runs them. The shipped file has none.
    options.add_session_config_entry("session.x64quantprecision", "1")
    session = onnxruntime.InferenceSession(str(args.model), options, providers=["CPUExecutionProvider"])
    model = OnnxModel(session, Pieces(VOCAB))
    rows = json.loads(args.fast.read_text(encoding="utf-8"))
    labels = json.loads(args.labels.read_text(encoding="utf-8"))
    print(f"reading {len(rows)} texts with the model", file=sys.stderr, flush=True)
    model.prepare(part for row in rows for part in parts(tokens(row["text"])))
    analysed = analyse(rows, model, load_dictionary(DICTIONARY))
    if args.sweep:
        sweep(analysed, labels)
        return
    levels = Levels(*given)
    report(score_analysed(analysed, labels, levels))
    if args.unlabelled:
        found = unlabelled_changes(analysed, labels, levels)
        args.unlabelled.write_text(json.dumps(found, ensure_ascii=False, indent=1), encoding="utf-8")
        print(f"{len(found)} changes to label in {args.unlabelled}", file=sys.stderr)


if __name__ == "__main__":
    main()
