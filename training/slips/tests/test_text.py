import pickle
import random
import unittest
from collections import Counter
from pathlib import Path

from text import (
    LETTER_ID,
    LETTERS,
    MAX_LETTERS,
    MAX_PIECES,
    Pieces,
    Token,
    is_checkable,
    letter_ids,
    slip,
    tokens,
)

VOCAB = Path(__file__).resolve().parents[2] / "deep-check" / ".cache" / "bert-mini-arabic" / "vocab.txt"
SHAPE_GROUPS = ["بتثنيى", "جحخ", "دذ", "رز", "سش", "صض", "طظ", "عغ", "فق", "هة"]


def checkable_words(text: str) -> list[str]:
    return [t.word for t in tokens(text) if is_checkable(t)]


class TokensTest(unittest.TestCase):
    def test_marks_are_ignored_but_offsets_kept(self):
        t = tokens("قد يُراجع")[1]
        self.assertEqual((t.typed, t.word, t.start, t.end), ("يُراجع", "يراجع", 3, 9))
        self.assertFalse(is_checkable(t))  # typed with a diacritic: never proposed

    def test_tatweel_stays_inside_its_word(self):
        (t,) = tokens("كتـــاب")
        self.assertEqual((t.typed, t.word), ("كتـــاب", "كتاب"))
        self.assertFalse(is_checkable(t))

    def test_marks_on_their_own_are_not_tokens(self):
        self.assertEqual([t.word for t in tokens("كتاب ـــ \u064e جديد")], ["كتاب", "جديد"])

    def test_decomposed_input_keeps_offsets_in_the_given_text(self):
        text = "ا\u0654حمد كتب ا\u0655لى"  # hamzas typed as separate combining characters
        first, second, third = tokens(text)
        self.assertEqual((first.word, first.start, first.end), ("أحمد", 0, 5))
        self.assertEqual((second.word, second.start, second.end), ("كتب", 6, 9))
        self.assertEqual((third.word, third.start, third.end), ("إلى", 10, 14))
        for t in (first, second, third):
            self.assertEqual(t.typed, text[t.start : t.end])
            self.assertTrue(is_checkable(t))  # a decomposed hamza is not a diacritic

    def test_only_plain_words_of_2_to_16_letters_are_checkable(self):
        text = "و كتاب 25 PDF 🙂 " + "ب" * 17
        self.assertEqual(checkable_words(text), ["كتاب"])
        self.assertEqual(checkable_words("بب " + "ب" * MAX_LETTERS), ["بب", "ب" * MAX_LETTERS])

    def test_other_tokens_are_kept_as_context(self):
        words = [t.word for t in tokens("عام ٢٠٢٥، PDF.")]
        self.assertEqual(words, ["عام", "٢٠٢٥", "،", "PDF", "."])

    def test_hidden_characters_do_not_break_tokens(self):
        self.assertEqual(checkable_words("كتاب\u200c جديد"), ["كتاب", "جديد"])
        self.assertEqual(checkable_words("\ufeffكتاب \u200f جديد\u200f"), ["كتاب", "جديد"])
        self.assertEqual(len(tokens("كتاب \u200b جديد")), 2)

    def test_a_hidden_character_inside_a_word_does_not_split_it(self):
        (t,) = tokens("مست\u200cشفى")
        self.assertEqual((t.word, t.start, t.end), ("مستشفى", 0, 7))
        self.assertFalse(is_checkable(t))

    def test_a_word_with_another_arabic_script_letter_is_not_cut_into_pieces(self):
        (t,) = tokens("\u06a9تاب")  # Persian kaf
        self.assertEqual((t.start, t.end), (0, 4))
        self.assertFalse(is_checkable(t))
        self.assertEqual(len(letter_ids(t.word)), 1)

    def test_no_part_of_a_word_is_ever_checkable_on_its_own(self):
        cases = {
            "a newer combining mark": "مستش\u08f0فيات",
            "a variation selector": "مستش\ufe0fفيات",
            "a combining grapheme joiner": "مستش\u034fفيات",
            "an invisible format character": "مستش\u2064فيات",
            "a presentation form": "كتا\ufe8f",
            "a small letter before a tatweel": "الكت\u06e5ـاب",
            "a letter of Arabic Extended": "كتا\u08a0ب",
        }
        for kind, text in cases.items():
            with self.subTest(kind):
                (t,) = tokens(text)
                self.assertEqual((t.start, t.end, t.typed), (0, len(text), text))
                self.assertFalse(is_checkable(t))

    def test_punctuation_and_ornate_parentheses_still_end_a_word(self):
        self.assertEqual(checkable_words("\ufd3fكتاب\ufd3e،جديد\u06d4"), ["كتاب", "جديد"])
        self.assertEqual(checkable_words("كتاب\u2064 جديد"), ["كتاب", "جديد"])

    def test_a_token_is_immutable(self):
        with self.assertRaises(AttributeError):
            Token(0, 1, "و", "و").start = 1


class LetterIdsTest(unittest.TestCase):
    def test_letters_are_numbered_from_1(self):
        self.assertEqual(len(LETTERS), 36)
        self.assertEqual((LETTERS[0], LETTERS[-1]), ("\u0621", "\u064a"))
        self.assertEqual(letter_ids("ءي"), [1, 36])
        self.assertEqual(LETTER_ID["ء"], 1)

    def test_long_words_are_cut(self):
        self.assertEqual(len(letter_ids("ب" * 40)), MAX_LETTERS)

    def test_non_arabic_tokens_give_one_id(self):
        self.assertEqual(letter_ids("25"), [37])
        self.assertEqual(letter_ids("٢٥"), [37])
        self.assertEqual(letter_ids("PDF"), [38])
        self.assertEqual(letter_ids("état"), [38])
        self.assertEqual(letter_ids("🙂"), [39])

    def test_other_scripts_and_unusual_arabic_letters_are_other(self):
        for word in ("\u06a9تاب", "كتا\ufe8f", "αβγ", "мир"):
            with self.subTest(word):
                self.assertEqual(letter_ids(word), [39])


class PiecesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not VOCAB.exists():
            raise FileNotFoundError(f"{VOCAB} is missing: run python training/deep-check/fetch.py")
        cls.pieces = Pieces(VOCAB)

    def test_pieces_ignore_hamza_and_stay_short(self):
        self.assertEqual(self.pieces.ids("أحمد"), self.pieces.ids("احمد"))
        self.assertLessEqual(len(self.pieces.ids("والمستشفيات")), MAX_PIECES)

    def test_pieces_match_the_browser_tokenizer(self):
        # taken from readWordPiece in packages/checker-ar/src/wordpiece.ts, on the same vocab.txt
        self.assertEqual(self.pieces.ids("كتاب"), (2721,))
        self.assertEqual(self.pieces.ids("أحمد"), (2413,))
        self.assertEqual(self.pieces.ids("والمستشفيات"), (5723, 7048))  # the second is a ## piece

    def test_control_and_format_characters_are_dropped(self):
        for hidden in ("\u200c", "\x07", "\ue000", "\ufffd"):
            with self.subTest(repr(hidden)):
                self.assertEqual(self.pieces.ids(f"كت{hidden}اب"), self.pieces.ids("كتاب"))

    def test_a_word_over_100_characters_is_unknown(self):
        unknown = self.pieces.ids("")
        self.assertEqual(self.pieces.ids("ب" * 101), unknown)
        self.assertNotEqual(self.pieces.ids("ب" * 100), unknown)

    def test_it_can_be_pickled_for_data_loader_workers(self):
        copy = pickle.loads(pickle.dumps(self.pieces))
        self.assertEqual(copy.ids("والمستشفيات"), (5723, 7048))

    def test_a_word_without_pieces_is_unknown(self):
        unknown = self.pieces.ids("\U00013000")  # a hieroglyph
        self.assertEqual(len(unknown), 1)
        self.assertEqual(self.pieces.ids(""), unknown)


class SlipTest(unittest.TestCase):
    def test_slips_follow_the_design(self):
        rng = random.Random(1)
        word = "يعرفون"  # no letter that sounds like another
        made = [slip(word, rng) for _ in range(20000)]
        self.assertTrue(all(len(s) == len(word) for s in made))
        changed = Counter(sum(a != b for a, b in zip(word, s)) for s in made)
        self.assertAlmostEqual(changed[1] / 20000, 0.62, delta=0.05)
        self.assertAlmostEqual(changed[2] / 20000, 0.33, delta=0.02)
        self.assertAlmostEqual(changed[3] / 20000, 0.05, delta=0.01)
        self.assertEqual(changed[0], 0)
        self.assertLessEqual(max(changed), 3)

    def test_most_wrong_letters_have_the_same_shape(self):
        rng = random.Random(2)
        word = "يعرفون"  # no letter that sounds like another
        pairs = [(a, b) for _ in range(5000) for a, b in zip(word, slip(word, rng)) if a != b]
        same = sum(any(a in g and b in g for g in SHAPE_GROUPS) for a, b in pairs)
        # 90% by choice, plus the neighbouring keys that happen to share a shape
        self.assertAlmostEqual(same / len(pairs), 0.91, delta=0.02)

    def test_a_letter_without_a_shape_group_gets_a_neighbouring_key(self):
        rng = random.Random(3)
        self.assertEqual({slip("ك", rng) for _ in range(500)}, set("مطحجزظق"))  # ق by ear

    def test_letters_that_sound_alike_are_often_swapped(self):
        rng = random.Random(6)
        pairs = [
            ("هاتف", "هاطف"), ("طريق", "تريق"), ("بريد", "بريض"), ("يضرب", "يظرب"), ("يضرب", "يدرب"),
            ("نظيف", "نضيف"), ("نظيف", "نزيف"), ("يبذل", "يبزل"), ("جهاز", "جهاذ"), ("سمع", "صمع"),
            ("بحث", "بحس"), ("رخيص", "رخيس"), ("قلب", "كلب"), ("كلب", "قلب"),
        ]
        for word, swapped in pairs:
            with self.subTest(word=word, swapped=swapped):
                share = sum(slip(word, rng) == swapped for _ in range(3000)) / 3000
                self.assertGreater(share, 0.1)

    def test_a_third_of_the_words_that_can_be_are_slipped_by_ear(self):
        rng = random.Random(7)
        # ل and م have no other shape, and no neighbour of theirs is ق, so ق comes only by ear.
        share = sum("ق" in slip("ملك", rng) for _ in range(5000)) / 5000
        self.assertAlmostEqual(share, 0.35, delta=0.03)

    def test_sounds_that_only_mix_at_the_end_of_a_word_are_swapped_only_there(self):
        rng = random.Random(8)
        self.assertIn("شربة", {slip("شربت", rng) for _ in range(500)})
        self.assertIn("حيات", {slip("حياة", rng) for _ in range(500)})
        self.assertIn("مبنا", {slip("مبنى", rng) for _ in range(500)})
        # At the start, ة comes only as ت's neighbour on the keyboard, so rarely.
        share = sum(slip("تمر", rng).startswith("ة") for _ in range(5000)) / 5000
        self.assertLess(share, 0.02)

    def test_a_slip_by_ear_can_come_with_dropped_hamza_and_haa_for_taa_marbuta(self):
        rng = random.Random(9)
        made = Counter(slip("أسئلة", rng) for _ in range(5000))
        self.assertGreater(made["اصيله"], 50)  # ص by ear, the rest as a careless writer types it
        self.assertGreater(made["أصئلة"], made["اصيله"])
        self.assertEqual(made["اسيله"], 0)  # never on its own: hamza is the fast check's

    def test_a_word_that_cannot_change_comes_back_unchanged(self):
        rng = random.Random(4)
        for word in ("أإآ", "PDF", ""):
            self.assertEqual(slip(word, rng), word)

    def test_the_same_seed_gives_the_same_slips(self):
        first, second = random.Random(5), random.Random(5)
        self.assertEqual(
            [slip("مستشفيات", first) for _ in range(50)],
            [slip("مستشفيات", second) for _ in range(50)],
        )


if __name__ == "__main__":
    unittest.main()
