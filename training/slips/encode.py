"""Sentences to the number arrays that training reads.

    python encode.py <text.txt.gz> [--out .cache/data]

Writes to the --out folder, replacing that folder only once every file is written (it refuses a folder
that holds anything else):

- corpus.npy: the word id of every token, sentence after sentence
- offsets.npy: where each sentence starts in corpus.npy, and where the last one ends
- letters.npy, pieces.npy, checkable.npy: one row per word id, padded with 0
- words.txt: the word of each id, one per line

A word typed with marks or hidden characters is not checkable, so training never slips it. It has
its own id, so words.txt lists it twice if the text also types it plain.
"""

import argparse
import gzip
import os
import shutil
import sys
from array import array
from pathlib import Path

import numpy as np

from text import MAX_LETTERS, MAX_PIECES, Pieces, is_checkable, letter_ids, tokens

MIN_TOKENS = 4
MAX_TOKENS = 64  # longer sentences are cut here
OUTPUTS = ("corpus.npy", "offsets.npy", "letters.npy", "pieces.npy", "checkable.npy", "words.txt")

HERE = Path(__file__).resolve().parent
DATA = HERE / ".cache" / "data"
VOCAB = HERE.parent / "deep-check" / ".cache" / "bert-mini-arabic" / "vocab.txt"


def _check_replaceable(out: Path) -> None:
    """Exits if replacing `out` could lose anything but an earlier run's files."""
    if not os.path.lexists(out):
        return
    if getattr(os.lstat(out), "st_reparse_tag", 0) or out.is_symlink():  # a junction or a link
        sys.exit(f"the output folder is a link: {out}")
    others = sorted(p.name for p in out.iterdir() if p.name not in OUTPUTS or not p.is_file())
    if others:
        sys.exit(f"the output folder holds other files, move them first: {out / others[0]}")


def encode(source: Path, out: Path, vocab: Path) -> None:
    """Encodes the gzipped sentences of `source`, one per line, into the files of `out`."""
    _check_replaceable(out)
    pieces = Pieces(vocab)
    ids: dict[tuple[str, bool], int] = {}  # (word, checkable) to word id, in order of first use
    corpus = array("i")  # typed arrays: a list of 115 million numbers would not fit in memory
    offsets = array("q", [0])

    with gzip.open(source, "rt", encoding="utf-8") as lines:
        for line in lines:
            found = tokens(line)
            if len(found) < MIN_TOKENS:
                continue
            for token in found[:MAX_TOKENS]:
                corpus.append(ids.setdefault((token.word, is_checkable(token)), len(ids)))
            offsets.append(len(corpus))
    if not ids:
        sys.exit(f"no sentence of {MIN_TOKENS} tokens or more in {source}")
    print(f"sentences: {len(offsets) - 1}\ntokens: {len(corpus)}\nwords: {len(ids)}", flush=True)

    letters = np.zeros((len(ids), MAX_LETTERS), np.uint8)
    word_pieces = np.zeros((len(ids), MAX_PIECES), np.uint16)
    checkable = np.zeros(len(ids), bool)
    for (word, can_check), i in ids.items():
        found_letters, found_pieces = letter_ids(word), pieces.ids(word)
        letters[i, : len(found_letters)] = found_letters
        word_pieces[i, : len(found_pieces)] = found_pieces
        checkable[i] = can_check

    # Written beside the target and swapped in whole, so old and new files are never mixed.
    new, old = out.with_name(out.name + ".new"), out.with_name(out.name + ".old")
    if new.exists():  # left by a run that was killed
        shutil.rmtree(new)
    if old.exists():
        if out.exists():
            shutil.rmtree(old)
        else:  # killed between the two renames: these are the last complete files
            old.rename(out)
    new.mkdir(parents=True)
    try:
        np.save(new / "corpus.npy", np.frombuffer(corpus, np.int32))
        np.save(new / "offsets.npy", np.frombuffer(offsets, np.int64))
        np.save(new / "letters.npy", letters)
        np.save(new / "pieces.npy", word_pieces)
        np.save(new / "checkable.npy", checkable)
        (new / "words.txt").write_text("\n".join(word for word, _ in ids), encoding="utf-8", newline="\n")
        _check_replaceable(out)  # again: encoding takes minutes
        if out.exists():
            out.rename(old)
        new.rename(out)
    finally:
        if old.exists() and not out.exists():  # the swap failed: restore before cleaning up
            old.rename(out)
        if new.exists():
            shutil.rmtree(new)
    if old.exists():
        shutil.rmtree(old)


def main() -> None:
    parser = argparse.ArgumentParser(description="Encodes extract.py's sentences for training.")
    parser.add_argument("source", type=Path, help="the gzipped text that extract.py wrote")
    parser.add_argument("--out", type=Path, default=DATA, help="the folder train.py reads as --data")
    args = parser.parse_args()
    encode(args.source, args.out, VOCAB)


if __name__ == "__main__":
    main()
