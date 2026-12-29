"""The words the Arabic dictionary is missing, from the typing-slips model's training text (AgDR-0034).

    python training/words/build.py <half.txt.gz> <vocab.txt> <out.txt.gz>

Reads one plain sentence per line, as training/slips/extract.py writes them. Needs only Python's standard library.
The output is the list itself, one word per line, sorted and gzipped. The same input gives the same text; the
gzip bytes can differ on another zlib build.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import re
from collections import Counter
from multiprocessing import Pool
from pathlib import Path
from typing import Iterable, Iterator, Mapping

# hamza to ghain, and faa to yaa: the letters spell.ts accepts
_WORD = re.compile("[ء-غف-ي]+")
MIN_LETTERS = 3  # shorter ones on Wikipedia are mostly names, abbreviations and pieces of words
MAX_LETTERS = 20
MIN_SENTENCES = 5
SLIP_RATIO = 100
_CHUNK_LINES = 150_000

# Forms that are compared as one: a rarer spelling of the same word is taken for a mistake.
_FOLD = str.maketrans({"ة": "ه", "ى": "ي", "أ": "ا", "إ": "ا", "آ": "ا", "ؤ": "و", "ئ": "ي", "ء": None})
# Letters of one shape, whose dots are easily mistyped, as in training/slips/README.md.
_SHAPES = ("بتثنيى", "جحخ", "دذ", "رز", "سش", "صض", "طظ", "عغ", "فق", "هة")
_SHAPE_OF = {letter: group for group in _SHAPES for letter in group}


def count_sentences(lines: Iterable[str]) -> Counter[str]:
    """In how many of the sentences each word stands. A word twice in a sentence counts once."""
    counts: Counter[str] = Counter()
    for line in lines:
        counts.update(set(_WORD.findall(line)))
    return counts


def _likely_variant(word: str, count: int, commonest: Mapping[str, int]) -> bool:
    return commonest[word.translate(_FOLD)] > count


def _likely_slip(word: str, count: int, counts: Mapping[str, int]) -> bool:
    """Whether a word one dot mistake away is more than SLIP_RATIO times as common."""
    limit = SLIP_RATIO * count
    return any(
        other != letter and counts.get(word[:i] + other + word[i + 1 :], 0) > limit
        for i, letter in enumerate(word)
        for other in _SHAPE_OF.get(letter, "")
    )


def missing_words(counts: Mapping[str, int], vocabulary: set[str]) -> list[str]:
    """The words to add, sorted by code point."""
    commonest: dict[str, int] = {}
    for word, count in counts.items():
        form = word.translate(_FOLD)
        commonest[form] = max(commonest.get(form, 0), count)
    return sorted(
        word
        for word, count in counts.items()
        if count >= MIN_SENTENCES
        and MIN_LETTERS <= len(word) <= MAX_LETTERS
        and word not in vocabulary
        and not _likely_variant(word, count, commonest)
        and not _likely_slip(word, count, counts)
    )


def _chunks(path: Path) -> Iterator[list[str]]:
    with gzip.open(path, "rt", encoding="utf-8") as text:
        chunk: list[str] = []
        for line in text:
            chunk.append(line)
            if len(chunk) == _CHUNK_LINES:
                yield chunk
                chunk = []
        yield chunk


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("sentences", type=Path)
    parser.add_argument("vocabulary", type=Path, help="tinyfix-ar's vocab.txt; its words, right or wrong, are left out")
    parser.add_argument("out", type=Path)
    args = parser.parse_args()

    vocabulary = set(args.vocabulary.read_text(encoding="utf-8").splitlines())
    counts: Counter[str] = Counter()
    with Pool(6) as pool:
        for part in pool.imap_unordered(count_sentences, _chunks(args.sentences)):
            counts.update(part)
    words = missing_words(counts, vocabulary)
    text = "".join(f"{word}\n" for word in words).encode()
    packed = gzip.compress(text, 9, mtime=0)
    args.out.write_bytes(packed)
    print(f"{len(counts):,} different words read, {len(words):,} kept")
    print(f"text   {len(text):,} bytes, SHA-256 {hashlib.sha256(text).hexdigest()}")
    print(f"packed {len(packed):,} bytes, SHA-256 {hashlib.sha256(packed).hexdigest()}")


if __name__ == "__main__":
    main()
