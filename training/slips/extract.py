"""Plain Arabic sentences from a Wikipedia XML dump, one per line, gzipped.

    bzcat dump.xml.bz2 | python3 extract.py exclude-pages.txt out.txt.gz --keep 0.5 --seed 1

Needs only Python 3.8 and its standard library, so it can run alone on another machine.
The same dump, page list, --keep and --seed give the same bytes.
"""

from __future__ import annotations

import argparse
import gzip
import hashlib
import html
import os
import random
import re
import sys
from multiprocessing import Pool
from pathlib import Path
from typing import Iterator, NamedTuple, TextIO

# Comments, references and elements whose content isn't prose.
_DROPPED = [
    re.compile(pattern, re.S | re.I)
    for pattern in (
        r"<!--.*?-->",
        r"<ref[^>]*/>",
        r"<ref.*?</ref>",
        r"<(math|gallery|table|timeline|code|syntaxhighlight|poem)\b.*?</\1>",
    )
]
_TEMPLATE = re.compile(r"\{\{[^{}]*\}\}")
_TEMPLATE_DEPTH = 6
_TABLE = re.compile(r"\{\|[^{}]*?\|\}", re.S)
_FILE_OR_CATEGORY = re.compile(
    r"\[\[(?:ملف|صورة|File|Image|تصنيف|Category):(?:[^\[\]]|\[\[[^\[\]]*\]\])*\]\]", re.I
)
_LINK = re.compile(r"\[\[(?:[^\[\]|]*\|)?([^\[\]|]*)\]\]")
_EXTERNAL_LINK = re.compile(r"\[https?://\S+\s*([^\]]*)\]")
_TAG = re.compile(r"<[^>]+>")
# Diacritics, dagger alef, tatweel and direction and joining controls.
_MARKS = re.compile(r"[\u064B-\u0652\u0670\u0640\u200b-\u200f\u202a-\u202e\u2066-\u2069]")
_SENTENCE_END = re.compile(r"(?<=[.!?؟؛])\s+")
_ARABIC_WORD = re.compile(r"[\u0621-\u064A]{2,}")
_LEFTOVER_MARKUP = re.compile(r"[{}|\[\]<>=]")
_NOT_PROSE_STARTS = "=|!{*#:;"
_MIN_LINE_CHARACTERS = 40
_MIN_SENTENCE_WORDS = 5
_MIN_ARABIC_SHARE = 0.7


class Counts(NamedTuple):
    """What an extraction read and wrote, for the data card."""

    pages: int
    sentences: int
    words: int
    sha256: str  # of the gzip file, whose bytes depend on the zlib build
    text_sha256: str  # of the unpacked text, which doesn't
    excluded: int  # listed pages found in the dump and left out


def clean(wikitext: str) -> list[str]:
    """The prose sentences of a page: markup, marks and mostly non-Arabic sentences removed."""
    text = html.unescape(html.unescape(wikitext))
    for dropped in _DROPPED:
        text = dropped.sub(" ", text)
    for _ in range(_TEMPLATE_DEPTH):  # innermost templates first
        text, replaced = _TEMPLATE.subn(" ", text)
        if not replaced:
            break
    text = _FILE_OR_CATEGORY.sub(" ", _TABLE.sub(" ", text))
    text = _LINK.sub(r"\1", text)
    text = _EXTERNAL_LINK.sub(r"\1", text)
    text = _TAG.sub(" ", text)
    text = _MARKS.sub("", text.replace("'''", "").replace("''", "").replace("\u00a0", " "))

    sentences = []
    for line in text.split("\n"):
        line = line.strip()
        if len(line) < _MIN_LINE_CHARACTERS or line[0] in _NOT_PROSE_STARTS or _LEFTOVER_MARKUP.search(line):
            continue
        for part in _SENTENCE_END.split(line):
            words = part.split()
            sentence = " ".join(words)
            if (
                len(words) >= _MIN_SENTENCE_WORDS
                and len(_ARABIC_WORD.findall(sentence)) >= _MIN_ARABIC_SHARE * len(words)
            ):
                sentences.append(sentence)
    return sentences


def pages(stream: TextIO, exclude: set[str], skipped: set[str] | None = None) -> Iterator[str]:
    """The wikitext of each article page (namespace 0, not a redirect) whose ID isn't excluded.

    The IDs of the article pages left out for being excluded are added to `skipped`.
    Raises ValueError if the dump ends early, inside a page or before its closing tag.
    """
    namespace = page_id = None
    redirect = in_page = opened = closed = False
    body: list[str] | None = None  # the lines of a text still being read

    def wanted() -> bool:
        if namespace != "0" or redirect:
            return False
        if page_id not in exclude:
            return True
        if skipped is not None:
            skipped.add(page_id)
        return False

    for line in stream:
        if body is not None:
            end = line.find("</text>")
            if end < 0:
                body.append(line)
                continue
            body.append(line[:end])
            if wanted():
                yield "".join(body)
            body = None
            continue
        tag = line.strip()
        if tag == "<page>":
            namespace = page_id = None
            redirect, in_page = False, True
        elif tag == "</page>":
            in_page = False
        elif tag.startswith("<mediawiki"):
            opened = True
        elif tag == "</mediawiki>":
            closed = True
        elif namespace is None and tag.startswith("<ns>"):
            namespace = tag[len("<ns>") : -len("</ns>")]
        elif page_id is None and tag.startswith("<id>"):
            page_id = tag[len("<id>") : -len("</id>")]
        elif tag.startswith("<redirect"):
            redirect = True
        elif tag.startswith("<text") and not tag.endswith("/>"):
            rest = line[line.index(">", line.index("<text")) + 1 :]
            end = rest.find("</text>")
            if end < 0:
                body = [rest]
            elif wanted():
                yield rest[:end]
    if in_page or (opened and not closed):
        raise ValueError("the dump ends early: it was cut off or not fully unpacked")


def load_exclude(path: Path) -> set[str]:
    """The page IDs held out for testing, one per line; blank lines and # comments are skipped.

    Exits if the list is missing or empty, or holds anything else.
    """
    try:
        lines = path.read_text(encoding="utf-8-sig").splitlines()
    except FileNotFoundError:
        sys.exit(f"no list of excluded pages at {path}")
    ids = {line.strip() for line in lines} - {""}
    ids = {line for line in ids if not line.startswith("#")}
    if not ids:
        sys.exit(f"the list of excluded pages is empty: {path}")
    wrong = sorted(line for line in ids if not line.isdigit())
    if wrong:
        sys.exit(f"not a page ID in {path}: {wrong[0]!r}")
    return ids


def extract(
    dump: TextIO, exclude: set[str], out: Path, keep: float, seed: int, processes: int
) -> Counts:
    """Writes a `keep` share of the dump's sentences to `out`, gzipped, chosen by `seed`.

    Nothing is left at `out` unless the whole dump was read and held at least one excluded page:
    none at all means the list was built for another dump.
    """
    rng = random.Random(seed)  # used only here, in page order, so `processes` can't change the choice
    read = sentences = words = 0
    skipped: set[str] = set()
    text_digest = hashlib.sha256()
    partial = out.with_name(out.name + ".partial")
    try:
        with Pool(processes) as pool, partial.open("wb") as raw:
            # No file name or time in the header: they would change the bytes from run to run.
            with gzip.GzipFile(filename="", mode="wb", compresslevel=6, fileobj=raw, mtime=0) as packed:
                for cleaned in pool.imap(clean, pages(dump, exclude, skipped), chunksize=64):
                    read += 1
                    for sentence in cleaned:
                        if rng.random() < keep:
                            data = sentence.encode("utf-8") + b"\n"
                            packed.write(data)
                            text_digest.update(data)
                            sentences += 1
                            words += len(sentence.split())
                    if read % 200_000 == 0:
                        print(f"{read} pages, {words} words", flush=True)
        if not read:
            raise ValueError("no article pages in the dump")
        if not skipped:
            raise ValueError("no excluded page is in the dump: is the list for another dump?")
        partial.replace(out)
    finally:
        if partial.exists():
            partial.unlink()

    digest = hashlib.sha256()
    with out.open("rb") as f:
        for block in iter(lambda: f.read(1 << 20), b""):
            digest.update(block)
    return Counts(read, sentences, words, digest.hexdigest(), text_digest.hexdigest(), len(skipped))


def _share(value: str) -> float:
    share = float(value)
    if not 0 < share <= 1:
        raise argparse.ArgumentTypeError("must be above 0 and at most 1")
    return share


def main() -> None:
    parser = argparse.ArgumentParser(description="Plain sentences from a Wikipedia dump on stdin.")
    parser.add_argument("exclude", type=Path, help="page IDs to leave out")
    parser.add_argument("out", type=Path, help="gzipped text to write, one sentence per line")
    parser.add_argument("--keep", type=_share, required=True, help="share of sentences to keep")
    parser.add_argument("--seed", type=int, required=True, help="which sentences are kept")
    parser.add_argument("--processes", type=int, default=max(1, (os.cpu_count() or 2) - 1))
    args = parser.parse_args()

    exclude = load_exclude(args.exclude)
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    counts = extract(sys.stdin, exclude, args.out, args.keep, args.seed, args.processes)
    print(f"pages read: {counts.pages}")
    print(f"sentences kept: {counts.sentences}")
    print(f"words kept: {counts.words}")
    print(f"excluded pages skipped: {counts.excluded} of {len(exclude)} ids in the list")
    print(f"sha256 of the gzip file (depends on the zlib build): {counts.sha256}  {args.out.name}")
    print(f"sha256 of the unpacked text: {counts.text_sha256}")


if __name__ == "__main__":
    main()
