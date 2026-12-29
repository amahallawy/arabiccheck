import gzip
import tempfile
import unittest
from pathlib import Path
from unittest import mock

import numpy as np

from encode import encode
from text import LETTER_ID

# A made-up vocabulary: whole words only, so any other word is unknown.
VOCAB = ["[PAD]", "[UNK]", "ذهب", "الولد", "الى", "البيت", "من"]


class EncodeTest(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = Path(folder.name)
        self.vocab = self.folder / "vocab.txt"
        self.vocab.write_text("\n".join(VOCAB), encoding="utf-8")

    def encode(self, *sentences: str) -> dict:
        source = self.folder / "text.txt.gz"
        with gzip.open(source, "wt", encoding="utf-8") as f:
            f.write("".join(s + "\n" for s in sentences))
        out = self.folder / "data"
        encode(source, out, self.vocab)
        made = {p.stem: np.load(p) for p in out.glob("*.npy")}
        made["words"] = (out / "words.txt").read_text(encoding="utf-8").split("\n")
        return made

    def sentences(self, made: dict) -> list:
        ids, offsets = made["corpus"], made["offsets"]
        return [[made["words"][i] for i in ids[a:b]] for a, b in zip(offsets, offsets[1:])]

    def test_corpus_holds_word_ids_and_each_word_has_one_row(self):
        made = self.encode("ذهب الولد إلى البيت", "ذهب الولد من البيت")
        self.assertEqual(
            self.sentences(made), [["ذهب", "الولد", "إلى", "البيت"], ["ذهب", "الولد", "من", "البيت"]]
        )
        self.assertEqual(made["words"], ["ذهب", "الولد", "إلى", "البيت", "من"])
        self.assertEqual(
            (made["corpus"].dtype, made["offsets"].dtype), (np.dtype(np.int32), np.dtype(np.int64))
        )
        self.assertEqual((made["letters"].shape, made["letters"].dtype), ((5, 16), np.dtype(np.uint8)))
        self.assertEqual((made["pieces"].shape, made["pieces"].dtype), ((5, 5), np.dtype(np.uint16)))
        self.assertEqual(made["checkable"].dtype, np.dtype(bool))
        self.assertEqual(made["letters"][0].tolist(), [LETTER_ID[c] for c in "ذهب"] + [0] * 13)
        self.assertEqual(made["pieces"][2].tolist(), [VOCAB.index("الى"), 0, 0, 0, 0])

    def test_sentences_are_4_to_64_tokens(self):
        made = self.encode("ذهب الولد من", "ذهب " * 70, "ذهب الولد من البيت")
        self.assertEqual([len(s) for s in self.sentences(made)], [64, 4])

    def test_words_typed_with_marks_are_not_slipped(self):
        made = self.encode("ذَهب الولد من البيت", "ذهب الولد 25 PDF")
        first, second = made["corpus"][0], made["corpus"][4]
        self.assertNotEqual(first, second)  # typed with a mark, and typed plain
        self.assertEqual([made["words"][first], made["words"][second]], ["ذهب", "ذهب"])
        self.assertEqual(made["letters"][first].tolist(), made["letters"][second].tolist())
        checkable = [bool(made["checkable"][i]) for i in made["corpus"]]
        self.assertEqual(checkable, [False, True, True, True, True, True, False, False])

    def files(self) -> dict:
        return {p.name: p.read_bytes() for p in (self.folder / "data").iterdir()}

    def test_a_rerun_replaces_the_files(self):
        self.encode("ذهب الولد من البيت")
        made = self.encode("ذهب الولد إلى البيت")
        self.assertEqual(made["words"], ["ذهب", "الولد", "إلى", "البيت"])
        self.assertEqual(sorted(p.name for p in self.folder.iterdir()), ["data", "text.txt.gz", "vocab.txt"])

    def test_a_failed_rerun_leaves_the_old_files(self):
        self.encode("ذهب الولد من البيت")
        before = self.files()
        save, saved = np.save, []

        def fail_on_the_third(*args):
            if len(saved) == 2:
                raise OSError("disk full")
            saved.append(args)
            save(*args)

        with mock.patch("numpy.save", fail_on_the_third), self.assertRaises(OSError):
            self.encode("ذهب الولد إلى البيت الكبير")
        self.assertEqual(self.files(), before)
        self.assertEqual(sorted(p.name for p in self.folder.iterdir()), ["data", "text.txt.gz", "vocab.txt"])

    def test_text_with_no_sentence_long_enough_is_refused(self):
        with self.assertRaises(SystemExit):
            self.encode("ذهب الولد")


if __name__ == "__main__":
    unittest.main()
