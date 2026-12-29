"""The golden file is well formed and agrees with text.py's tokens. It needs no model."""

import json
import re
import unittest
from pathlib import Path

from text import LETTER_ID, is_checkable, tokens

HERE = Path(__file__).resolve().parent
GOLDEN = json.loads((HERE / "golden.json").read_text(encoding="utf-8"))


class GoldenTest(unittest.TestCase):
    def test_the_model_file_is_named_by_its_hash(self) -> None:
        self.assertRegex(GOLDEN["model"]["sha256"], re.compile(r"\A[0-9a-f]{64}\Z"))
        self.assertGreater(GOLDEN["model"]["bytes"], 0)

    def test_there_are_20_different_sentences(self) -> None:
        self.assertEqual(len({s["text"] for s in GOLDEN["sentences"]}), 20)

    def test_the_words_are_those_of_text_py(self) -> None:
        for sentence in GOLDEN["sentences"]:
            self.assertEqual([t["word"] for t in sentence["tokens"]], [t.word for t in tokens(sentence["text"])])

    def test_only_a_checkable_word_has_another_word_of_the_same_length(self) -> None:
        for sentence in GOLDEN["sentences"]:
            for token, found in zip(tokens(sentence["text"]), sentence["tokens"], strict=True):
                self.assertEqual(found["best"] is None, found["lead"] is None)
                if found["best"] is None:
                    continue
                self.assertTrue(is_checkable(token))
                self.assertNotEqual(found["best"], found["word"])
                self.assertEqual(len(found["best"]), len(found["word"]))
                self.assertTrue(set(found["best"]) <= LETTER_ID.keys())

    def test_no_feminine_yaa_form_is_outweighed(self) -> None:
        cases = json.loads((HERE / "feminine.json").read_text(encoding="utf-8"))
        feminine = {word for case in cases for word in case["feminine"]}
        found = [t for s in GOLDEN["sentences"] for t in s["tokens"] if t["word"] in feminine]
        self.assertTrue(found)
        for token in found:
            self.assertLessEqual(token["lead"] or 0, 0, token["word"])


if __name__ == "__main__":
    unittest.main()
