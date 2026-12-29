"""Tests for the rules that turn letter probabilities into suggestions and blocks."""

import math
import unittest

import numpy as np

from rules import Levels, adds, best_word, blocks, lead, parts
from text import LETTER_ID, MAX_LETTERS, tokens

LEVELS = Levels(add=4, person=6, block=6)


def probs(likely: str, by: float = 10) -> np.ndarray:
    """Letter scores where, at every position, `likely`'s letter leads every other letter by `by`."""
    scores = np.full((MAX_LETTERS, 37), -float(by))
    for i, letter in enumerate(likely):
        scores[i, LETTER_ID[letter]] = 0.0
    return scores


class PartsTest(unittest.TestCase):
    def test_long_text_is_split_without_losing_words(self):
        ts = tokens("كلمة " * 150)
        ps = parts(ts)
        self.assertTrue(all(len(p) <= 60 for p in ps))
        self.assertEqual(sum(ps, []), ts)
        self.assertEqual([len(p) for p in ps], [60, 60, 30])

    def test_a_part_ends_at_punctuation_after_12_tokens(self):
        for mark in ".!?؟؛":
            ts = tokens("كلمة " * 11 + mark + " كلمة")
            self.assertEqual([len(p) for p in parts(ts)], [12, 1], mark)

    def test_earlier_punctuation_does_not_end_a_part(self):
        ts = tokens("كلمة " * 10 + ". كلمة")
        self.assertEqual([len(p) for p in parts(ts)], [12])

    def test_no_tokens_make_no_parts(self):
        self.assertEqual(parts([]), [])


class LeadTest(unittest.TestCase):
    def test_lead_sums_the_letters_that_differ(self):
        self.assertEqual(lead("يزسم", "يرسم", probs(likely="يرسم", by=3)), 3)
        self.assertEqual(lead("يرسم", "يزسم", probs(likely="يرسم", by=3)), -3)
        self.assertEqual(lead("تزسم", "يرسم", probs(likely="يرسم", by=3)), 6)


class BestWordTest(unittest.TestCase):
    def test_best_word_is_the_likeliest_dictionary_word(self):
        self.assertEqual(best_word("يزسم", probs(likely="يرسم"), {"يرسم", "ترسم"}), ("يرسم", 10.0))
        self.assertEqual(best_word("يزسم", probs(likely="يرسم"), set()), (None, -math.inf))

    def test_the_typed_word_and_other_lengths_are_not_offered(self):
        found = best_word("يرسم", probs(likely="يرسم"), {"يرسم", "يرسمون", "رسم"})
        self.assertEqual(found, (None, -math.inf))

    def test_column_0_is_never_a_letter(self):
        scores = probs(likely="يرسم")
        scores[:, 0] = 5.0
        self.assertEqual(best_word("يزسم", scores, {"يرسم"}), ("يرسم", 10.0))


class AddingTest(unittest.TestCase):
    D = {"ترسم", "يرسم", "كتابه", "كتابة", "مدرسة"}

    def test_adding(self):
        self.assertTrue(adds("يزسم", "يرسم", 4.0, self.D, LEVELS))
        self.assertFalse(adds("يزسم", "يرسم", 3.9, self.D, LEVELS))
        self.assertFalse(adds("ترسم", "يرسم", 5.9, self.D, LEVELS))  # person change: higher level
        self.assertTrue(adds("ترسم", "يرسم", 6.0, self.D, LEVELS))
        self.assertFalse(adds("كتابه", "كتابة", 20.0, self.D, LEVELS))  # both are words
        self.assertTrue(adds("مدرسه", "مدرسة", 4.0, self.D, LEVELS))  # the typed one isn't

    def test_two_words_differing_only_in_yaa_are_left_to_the_fast_check(self):
        self.assertFalse(adds("علي", "على", 20.0, {"علي", "على"}, LEVELS))

    def test_a_person_change_after_a_clitic_needs_the_higher_level(self):
        for typed, other in [("ونناشد", "وتناشد"), ("فيرسم", "فترسم"), ("وسيكتب", "وسنكتب")]:
            self.assertFalse(adds(typed, other, 5.9, set(), LEVELS), typed)
            self.assertTrue(adds(typed, other, 6.0, set(), LEVELS), typed)

    def test_the_same_letters_inside_a_word_are_not_a_person_change(self):
        self.assertTrue(adds("مكنبة", "مكتبة", 4.0, set(), LEVELS))


class BlockingTest(unittest.TestCase):
    def test_blocking(self):
        self.assertTrue(blocks("الفوائض", "الفوائد", probs(likely="الفوائض", by=22), LEVELS))
        self.assertFalse(blocks("اتخاد", "اتخاذ", probs(likely="اتخاذ", by=3), LEVELS))
        self.assertFalse(blocks("دوله", "دولة", probs(likely="دوله", by=22), LEVELS))  # ة/ه only
        self.assertFalse(blocks("الى", "إلى", probs(likely="الى", by=22), LEVELS))  # hamza only
        self.assertFalse(blocks("إل", "إلى", probs(likely="إل", by=22), LEVELS))  # length differs

    def test_the_block_level_itself_blocks(self):
        self.assertTrue(blocks("الفوائض", "الفوائد", probs(likely="الفوائض", by=6), LEVELS))
        self.assertFalse(blocks("الفوائض", "الفوائد", probs(likely="الفوائض", by=5.9), LEVELS))

    def test_hamza_seats_and_yaa_are_never_blocked(self):
        for typed, replacement in [("مسئول", "مسؤول"), ("مسوول", "مسؤول"), ("قارء", "قارئ"), ("علي", "على")]:
            self.assertFalse(blocks(typed, replacement, probs(likely=typed, by=22), LEVELS), typed)

    def test_a_hamza_change_with_another_letter_change_is_blocked(self):
        self.assertTrue(blocks("اتخاد", "إتخاذ", probs(likely="اتخاد", by=22), LEVELS))

    def test_a_swap_of_dad_and_za_is_never_blocked(self):
        for typed, replacement in [("ظغط", "ضغط"), ("ضلام", "ظلام"), ("الظوظاء", "الضوضاء"), ("ضفيرة", "ظفيرة")]:
            self.assertFalse(blocks(typed, replacement, probs(likely=typed, by=1000), LEVELS), typed)

    def test_a_swap_of_dad_and_za_with_another_change_is_blocked(self):
        for typed, replacement in [("ضلاب", "ظلام"), ("انضر", "أنظر"), ("ضهيره", "ظهيرة")]:
            self.assertTrue(blocks(typed, replacement, probs(likely=typed, by=22), LEVELS), typed)

    def test_words_the_model_cannot_read_are_never_blocked(self):
        scores = probs(likely="كتاب", by=22)
        self.assertFalse(blocks("abc", "abd", scores, LEVELS))
        self.assertFalse(blocks("كتاب", "كتا1", scores, LEVELS))
        self.assertFalse(blocks("ب" * 17, "ت" * 17, scores, LEVELS))

    def test_a_one_letter_word_is_never_blocked(self):
        self.assertFalse(blocks("د", "ذ", probs(likely="د", by=22), LEVELS))


if __name__ == "__main__":
    unittest.main()
