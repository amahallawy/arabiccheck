"""Tests for measuring a slips model on top of saved fast-check results. The model is a fake."""

import io
import tempfile
import unittest
from contextlib import redirect_stdout
from pathlib import Path

import numpy as np

from rules import Levels
from simulate import (
    OnnxModel,
    analyse,
    final_changes,
    load_dictionary,
    report,
    score,
    score_analysed,
    sweep,
    sweep_levels,
    unlabelled_changes,
)
from text import LETTER_ID, MAX_LETTERS, MAX_PIECES, Pieces, Token, tokens

LEVELS = Levels(add=4, person=6, block=6)
DICTIONARY = {"يرسم", "اتخاذ", "الفوائد", "الفوائض", "مكتبة", "الكتاب"}


AGREES = {"يتخد": "يتخذ", "اتخاد": "اتخاذ"}  # fast-check fixes the fake model agrees with


class FakeModel:
    """Scores every word as typed, except the words in `likely`, which it reads as their value."""

    def __init__(self, likely: dict[str, str] | None = None, by: float = 10) -> None:
        self.likely = likely or {}
        self.by = by
        self.read: list[list[str]] = []

    def __call__(self, part: list[Token]) -> np.ndarray:
        self.read.append([t.word for t in part])
        scores = np.full((len(part), MAX_LETTERS, 37), -float(self.by))
        for j, token in enumerate(part):
            for i, letter in enumerate(self.likely.get(token.word, token.word)[:MAX_LETTERS]):
                if letter in LETTER_ID:
                    scores[j, i, LETTER_ID[letter]] = 0.0
        return scores


def span(text: str, typed: str, replacement: str) -> list:
    """A change as fast-check.ts writes it: UTF-16 offsets."""
    start = len(text[: text.index(typed)].encode("utf-16-le")) // 2
    return [start, start + len(typed), replacement]


def row(set_name: str, text: str, expected: str | None = None, changes: list[tuple[str, str]] | None = None) -> dict:
    return {
        "set": set_name,
        "text": text,
        "expected": text if expected is None else expected,
        "changes": [span(text, typed, replacement) for typed, replacement in changes or []],
    }


def run(rows: list[dict], labels: dict[str, str] | None = None, model: FakeModel | None = None):
    return score(rows, labels or {}, LEVELS, model or FakeModel(AGREES), DICTIONARY)


def final(one_row: dict, model: FakeModel, levels: Levels = LEVELS) -> list:
    return final_changes(analyse([one_row], model, DICTIONARY)[0], levels)


class ScoreTest(unittest.TestCase):
    NEWS = [row("news", "قال إنه لن يتخد قرارا اليوم", changes=[("يتخد", "يتخذ")])]
    KEY = "يتخد|يتخذ|ال إنه لن يتخد قرارا الي"

    def test_an_unlabelled_change_gives_no_figure(self):
        r = run(self.NEWS)["news"]
        self.assertIsNone(r.false_alarms)
        self.assertIsNone(r.precision)
        self.assertEqual(r.unlabelled, (self.KEY,))

    def test_labels_give_the_figures(self):
        for label, expected in [("fix", (1, 0, 0)), ("wrong-fix", (0, 1, 0)), ("false-alarm", (0, 0, 1))]:
            r = run(self.NEWS, {self.KEY: label})["news"]
            self.assertEqual((r.fixed, r.wrong, r.false_alarms), expected, label)
            self.assertEqual(r.unlabelled, ())
            self.assertEqual(r.words, 6)

    def test_an_unknown_label_is_an_error(self):
        with self.assertRaisesRegex(ValueError, "false alarm"):
            run(self.NEWS, {self.KEY: "false alarm"})

    def test_counts(self):
        # 3 errors: one fixed by the fast check, one added, one missed; one false change blocked.
        small = [
            row(
                "ar-errors",
                "اتخاد يزسم مدرسه الفوائض",
                "اتخاذ يرسم مدرسة الفوائض",
                changes=[("اتخاد", "اتخاذ"), ("الفوائض", "الفوائد")],
            )
        ]
        r = run(small, model=FakeModel(AGREES | {"يزسم": "يرسم"}))["ar-errors"]
        self.assertEqual((r.fixed, r.errors, r.wrong, r.false_alarms), (2, 3, 0, 0))
        self.assertEqual((r.words, r.precision), (4, 1.0))

    def test_wrong_fixes_false_alarms_and_precision(self):
        rows = [row("ar-errors", "يزسم الكناب", "يرسب الكناب")]
        r = run(rows, model=FakeModel({"يزسم": "يرسم", "الكناب": "الكتاب"}))["ar-errors"]
        self.assertEqual((r.fixed, r.wrong, r.false_alarms, r.precision), (0, 1, 1, 0.0))
        self.assertEqual(r.false_alarms_per_1000, 1000.0)  # per 1,000 correct words

    def test_a_change_across_two_words_is_never_a_fix_by_halves(self):
        rows = [row("ar-errors", "عن ما قليل", "عما ما قليل", changes=[("عن ما", "عما")])]
        r = run(rows)["ar-errors"]
        self.assertEqual((r.fixed, r.errors, r.wrong, r.false_alarms), (0, 1, 1, 1))

    def test_a_text_with_other_word_counts_is_rejected(self):
        with self.assertRaises(ValueError):
            run([row("ar-errors", "كلمة واحدة", "كلمة")])

    def test_sets_are_scored_apart(self):
        rows = [row("ar-clean", "يزسم"), row("ar-errors", "يزسم", "يرسم")]
        found = run(rows, model=FakeModel({"يزسم": "يرسم"}))
        self.assertEqual((found["ar-clean"].false_alarms, found["ar-errors"].fixed), (1, 1))
        self.assertEqual([(c.verdict, c.key) for c in found["ar-clean"].changes], [("false-alarm", "يزسم|يرسم|يزسم")])


class WordsAndKeysTest(unittest.TestCase):
    def test_punctuation_stays_with_its_word(self):
        rows = [row("ar-errors", "هنا يزسم، ثم", "هنا يرسم، ثم")]
        r = run(rows, model=FakeModel({"يزسم": "يرسم"}))["ar-errors"]
        self.assertEqual((r.words, r.errors, r.fixed, r.wrong, r.false_alarms), (3, 1, 1, 0, 0))

    def test_two_changes_in_one_word_count_as_one_word(self):
        rows = [row("ar-errors", "يزسم-يتخد", "يرسم-يتخذ", changes=[("يتخد", "يتخذ")])]
        r = run(rows, model=FakeModel(AGREES | {"يزسم": "يرسم"}))["ar-errors"]
        self.assertEqual((r.words, r.errors, r.fixed, r.wrong), (1, 1, 1, 0))
        self.assertEqual([c.verdict for c in r.changes], ["fix", "fix"])

    def test_a_key_is_clipped_at_the_end_of_the_text(self):
        r = run([row("news", "قال إنه لن يتخد", changes=[("يتخد", "يتخذ")])])["news"]
        self.assertEqual(r.unlabelled, ("يتخد|يتخذ|ال إنه لن يتخد",))


class FinalChangesTest(unittest.TestCase):
    def test_a_blocked_word_gets_no_other_suggestion(self):
        # The model would also read the word as a third one, far likelier than the typed word.
        blocked = row("ar-errors", "الفوائض", changes=[("الفوائض", "الفوائد")])
        model = FakeModel({"الفوائض": "القوائض"}, by=22)
        self.assertEqual(final(blocked, model, LEVELS), [])

    def test_a_change_the_model_does_not_mind_is_kept(self):
        kept = row("ar-errors", "اتخاد", changes=[("اتخاد", "اتخاذ")])
        self.assertEqual(final(kept, FakeModel({"اتخاد": "اتخاذ"})), [(0, 5, "اتخاذ")])

    def test_offsets_after_an_emoji_are_converted(self):
        text = "😀 يزسم اتخاد"
        one = row("ar-errors", text, changes=[("اتخاد", "اتخاذ")])
        self.assertEqual(one["changes"][0][0], 8)  # UTF-16: the emoji is two units
        changes = final(one, FakeModel(AGREES | {"يزسم": "يرسم"}))
        self.assertEqual([(text[a:b], new) for a, b, new in changes], [("يزسم", "يرسم"), ("اتخاد", "اتخاذ")])

    def test_changes_over_two_words_or_of_length_are_never_blocked(self):
        for typed, replacement in [("عن ما", "عنها"), ("الفوائض", "الفوائضة")]:
            one = row("ar-errors", typed, changes=[(typed, replacement)])
            self.assertEqual(final(one, FakeModel(by=22)), [(0, len(typed), replacement)], typed)

    def test_additions_follow_the_levels(self):
        one = row("ar-errors", "يزسم")
        model = FakeModel({"يزسم": "يرسم"}, by=4)
        self.assertEqual(final(one, model), [(0, 4, "يرسم")])
        self.assertEqual(final(one, model, Levels(add=5, person=6, block=6)), [])

    def test_words_that_are_not_checkable_get_nothing(self):
        one = row("ar-errors", "يَزسم و abc")
        self.assertEqual(final(one, FakeModel({"يزسم": "يرسم"})), [])

    def test_the_model_reads_each_part_once_as_typed(self):
        model = FakeModel()
        analyse([row("ar-errors", "كلمة " * 11 + ". اتخاد", changes=[("اتخاد", "اتخاذ")])], model, DICTIONARY)
        self.assertEqual([len(part) for part in model.read], [12, 1])
        self.assertEqual(model.read[1], ["اتخاد"])


def printed(function, *arguments) -> str:
    with redirect_stdout(io.StringIO()) as out:
        function(*arguments)
    return out.getvalue()


class OutputTest(unittest.TestCase):
    ROWS = [row("ar-clean", "يزسم"), row("ar-owner-text", "مكنبة", "مكتبة")]
    MODEL = {"يزسم": "يرسم", "مكنبة": "مكتبة"}

    def test_changes_are_listed_for_correct_text_only(self):
        out = printed(report, run(self.ROWS, model=FakeModel(self.MODEL)))
        self.assertIn('"يزسم|يرسم|يزسم"', out)
        self.assertNotIn("مكنبة", out)  # the owner's sets are given as totals only

    def test_a_sweep_counts_false_alarms_on_clean_sets(self):
        analysed = analyse(self.ROWS, FakeModel(self.MODEL), DICTIONARY)
        lines = printed(sweep, analysed, {}).splitlines()
        self.assertEqual(len(lines), len(sweep_levels()))
        self.assertEqual(lines[0], "add 3 person 3 block  4 | ar-clean f1 | ar-owner-text 100% p100% f0")

    def test_the_sweep_covers_the_ranges(self):
        found = sweep_levels()
        self.assertEqual({level.add for level in found}, set(range(3, 9)))
        self.assertEqual({level.block for level in found}, set(range(4, 11)))
        self.assertTrue(all(level.add <= level.person <= 10 for level in found))


class TogetherTest(unittest.TestCase):
    """news and un, which the design limits together."""

    ROWS = [
        row("ar-errors", "يزسم", "يرسم"),
        row("news", "قال إنه لن يتخد قرارا اليوم", changes=[("يتخد", "يتخذ")]),
        row("un", "تم اتخاد القرار. ثم يزسم الوفد", changes=[("اتخاد", "اتخاذ")]),
    ]
    MODEL = FakeModel(AGREES | {"يزسم": "يرسم"})
    NEWS_KEY = "يتخد|يتخذ|ال إنه لن يتخد قرارا الي"
    UN_KEYS = ["اتخاد|اتخاذ|تم اتخاد القرار. ث", "يزسم|يرسم|لقرار. ثم يزسم الوفد"]
    ALL = {NEWS_KEY: "false-alarm", UN_KEYS[0]: "fix", UN_KEYS[1]: "false-alarm"}
    LEVELS = Levels(add=4, person=6, block=6)

    def lines(self, labels: dict[str, str]) -> tuple[dict[str, list[str]], str]:
        """The report's table by set name, and the sweep's line at the same levels."""
        analysed = analyse(self.ROWS, self.MODEL, DICTIONARY)
        table = printed(report, score_analysed(analysed, labels, self.LEVELS)).split("\n\n")[0]
        swept = printed(sweep, analysed, labels).splitlines()
        line = next(x for x in swept if x.startswith("add 4 person 6 block  6 |"))
        return {x.split()[0]: x.split()[1:] for x in table.splitlines()[1:]}, line

    def test_news_and_un_are_also_counted_together(self):
        table, line = self.lines(self.ALL)
        # 2 false alarms in 12 words, 1 of which was a mistake
        self.assertEqual(table["news+un"], ["12", "-", "1", "-", "33%", "0", "2", "181.82"])
        self.assertEqual((table["news"][-1], table["un"][-1]), ("166.67", "200.00"))
        self.assertEqual(
            line,
            "add 4 person 6 block  6 | ar-errors 100% p100% f0 | news 166.67 | un 200.00 | news+un 181.82",
        )

    def test_nothing_partial_is_printed_while_a_change_is_unlabelled(self):
        table, line = self.lines({self.NEWS_KEY: "false-alarm", self.UN_KEYS[0]: "fix"})
        for name in ("un", "news+un"):
            self.assertEqual(table[name][2:7], ["-", "-", "-", "-", "-"], name)
            self.assertEqual(table[name][7:], ["?", "(1", "unlabelled)"], name)
        self.assertEqual(table["news"][-1], "166.67")
        self.assertIn("| un ? (1 unlabelled) | news+un ? (1 unlabelled)", line)

    def test_the_changes_without_a_label_are_listed_to_label_them(self):
        analysed = analyse(self.ROWS, self.MODEL, DICTIONARY)
        found = unlabelled_changes(analysed, {self.NEWS_KEY: "false-alarm"}, self.LEVELS)
        self.assertEqual(
            found,
            [
                {
                    "key": self.UN_KEYS[0],
                    "set": "un",
                    "typed": "اتخاد",
                    "replacement": "اتخاذ",
                    "by": "fast",
                    "sentence": "تم اتخاد القرار.",
                },
                {
                    "key": self.UN_KEYS[1],
                    "set": "un",
                    "typed": "يزسم",
                    "replacement": "يرسم",
                    "by": "model",
                    "sentence": "ثم يزسم الوفد",
                },
            ],
        )

    def test_unlabelled_is_not_a_label(self):
        labels = {self.NEWS_KEY: "unlabelled"}
        analysed = analyse(self.ROWS, self.MODEL, DICTIONARY)
        for read_labels in (score_analysed, unlabelled_changes):
            with self.assertRaisesRegex(ValueError, "unknown label 'unlabelled'"):
                read_labels(analysed, labels, self.LEVELS)

    def test_the_same_key_is_listed_once(self):
        analysed = analyse(self.ROWS[1:2] * 2, self.MODEL, DICTIONARY)
        self.assertEqual(len(unlabelled_changes(analysed, {}, self.LEVELS)), 1)


class FakeSession:
    """Stands in for an onnxruntime session: each place's scores are its first letter id and first piece id."""

    def __init__(self) -> None:
        self.fed: list[tuple[np.ndarray, np.ndarray]] = []

    def get_inputs(self):
        return [type("Input", (), {"name": name})() for name in ("first", "second")]

    def run(self, _outputs, feeds):
        letters, pieces = feeds["first"], feeds["second"]
        self.fed.append((letters, pieces))
        out = np.zeros((*letters.shape, 37), np.float32)
        out[..., 0] = letters[..., :1]
        out[..., 1] = pieces[..., :1]
        return [out]


def vocabulary(folder: str) -> Pieces:
    path = Path(folder) / "vocab.txt"
    path.write_text("[UNK]\nكتب\nقلم\n", encoding="utf-8")
    return Pieces(path)


class OnnxModelTest(unittest.TestCase):
    def test_parts_are_read_in_padded_batches_and_only_once(self):
        with tempfile.TemporaryDirectory() as folder:
            session = FakeSession()
            model = OnnxModel(session, vocabulary(folder), batch=8)
            long, short = tokens("كتب قلم ورق"), tokens("قلم")
            model.prepare([long, short, long])
            self.assertEqual(len(session.fed), 1)
            letters, pieces = session.fed[0]
            self.assertEqual((letters.shape, pieces.shape), ((2, 3, MAX_LETTERS), (2, 3, MAX_PIECES)))
            self.assertEqual(letters.dtype, np.int64)
            self.assertTrue((letters[0, 1:] == 0).all())  # the short part's empty places
            self.assertEqual(model(short)[0, 0, :2].tolist(), [LETTER_ID["ق"], 2])
            self.assertEqual((model(long).shape, model(short).shape), ((3, MAX_LETTERS, 37), (1, MAX_LETTERS, 37)))
            self.assertEqual(len(session.fed), 1)

    def test_a_part_not_prepared_is_read_when_asked(self):
        with tempfile.TemporaryDirectory() as folder:
            model = OnnxModel(FakeSession(), vocabulary(folder))
            self.assertEqual(model(tokens("كتب"))[0, 0, 1], 1)


class DictionaryTest(unittest.TestCase):
    def test_only_valid_words_are_taken(self):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "vocab.txt").write_bytes("كتب\r\nكتت\r\nقلم\r\n".encode())
            (Path(folder) / "valid.u8").write_bytes(bytes([1, 0, 1]))
            self.assertEqual(load_dictionary(Path(folder)), {"كتب", "قلم"})

    def test_files_that_disagree_are_rejected(self):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / "vocab.txt").write_text("كتب\n", encoding="utf-8")
            (Path(folder) / "valid.u8").write_bytes(bytes([1, 1]))
            with self.assertRaises(ValueError):
                load_dictionary(Path(folder))


if __name__ == "__main__":
    unittest.main()
