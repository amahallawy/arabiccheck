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
        self.assertEqual(letter_ids("🙂"), [39])


class PiecesTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        if not VOCAB.exists():
            raise FileNotFoundError(f"{VOCAB} is missing: run python training/deep-check/fetch.py")
        cls.pieces = Pieces(VOCAB)

    def test_pieces_ignore_hamza_and_stay_short(self):
        self.assertEqual(self.pieces.ids("أحمد"), self.pieces.ids("احمد"))
        self.assertLessEqual(len(self.pieces.ids("والمستشفيات")), MAX_PIECES)

    def test_a_word_without_pieces_is_unknown(self):
        unknown = self.pieces.ids("\ue000")
        self.assertEqual(len(unknown), 1)
        self.assertEqual(self.pieces.ids(""), unknown)


class SlipTest(unittest.TestCase):
    def test_slips_follow_the_design(self):
        rng = random.Random(1)
        word = "يستخدمون"
        made = [slip(word, rng) for _ in range(20000)]
        self.assertTrue(all(len(s) == len(word) for s in made))
        changed = Counter(sum(a != b for a, b in zip(word, s)) for s in made)
        self.assertAlmostEqual(changed[1] / 20000, 0.62, delta=0.05)
        self.assertLessEqual(max(changed), 3)

    def test_most_wrong_letters_have_the_same_shape(self):
        rng = random.Random(2)
        word = "يستخدمون"
        pairs = [(a, b) for _ in range(5000) for a, b in zip(word, slip(word, rng)) if a != b]
        same = sum(any(a in g and b in g for g in SHAPE_GROUPS) for a, b in pairs)
        # 90% by choice, plus the neighbouring keys that happen to share a shape
        self.assertAlmostEqual(same / len(pairs), 0.91, delta=0.02)

    def test_a_letter_without_a_shape_group_gets_a_neighbouring_key(self):
        rng = random.Random(3)
        self.assertEqual({slip("ك", rng) for _ in range(500)}, set("مطحجزظ"))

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
