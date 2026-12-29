import unittest

from build import MIN_SENTENCES, SLIP_RATIO, count_sentences, missing_words


class CountSentences(unittest.TestCase):
    def test_counts_a_word_once_per_sentence(self) -> None:
        counts = count_sentences(["قرأ كتاب عن كتاب.\n", "هذا كتاب، جديد\n"])
        self.assertEqual(counts["كتاب"], 2)
        self.assertEqual(counts["جديد"], 1)

    def test_reads_only_arabic_letters(self) -> None:
        self.assertEqual(set(count_sentences(["كتاب2 word ٣ (قلم)"])), {"كتاب", "قلم"})


class MissingWords(unittest.TestCase):
    def test_keeps_a_word_used_often_enough(self) -> None:
        counts = {"البصاق": MIN_SENTENCES, "متفهم": MIN_SENTENCES - 1}
        self.assertEqual(missing_words(counts, set()), ["البصاق"])

    def test_leaves_out_the_vocabulary_right_or_wrong(self) -> None:
        self.assertEqual(missing_words({"كتاب": 900, "البصاق": 30}, {"كتاب"}), ["البصاق"])

    def test_leaves_out_short_and_very_long_words(self) -> None:
        self.assertEqual(missing_words({"عج": 500, "ب" * 21: 500, "عجل": 500}, set()), ["عجل"])

    def test_leaves_out_a_rarer_spelling_of_the_same_word(self) -> None:
        # hamza, ta marbuta and alef maqsura; the commoner form counts even when the vocabulary has it
        counts = {"الايدز": 300, "الإيدز": 900, "اندماجيه": 6, "اندماجية": 38, "مستشفي": 9, "مستشفى": 5000}
        self.assertEqual(missing_words(counts, {"مستشفى"}), ["الإيدز", "اندماجية"])

    def test_leaves_out_a_likely_dot_slip_but_not_a_rare_word_near_a_common_one(self) -> None:
        common = 10 * SLIP_RATIO
        self.assertEqual(missing_words({"المشرقة": common, "المسرقة": 9}, {"المشرقة"}), [])
        self.assertEqual(missing_words({"المشرقة": common, "المسرقة": 10}, {"المشرقة"}), ["المسرقة"])

    def test_is_sorted_by_code_point(self) -> None:
        words = missing_words({"يوم": 9, "ءاء": 9, "غيم": 9, "فجر": 9}, set())
        self.assertEqual(words, sorted(words))


if __name__ == "__main__":
    unittest.main()
