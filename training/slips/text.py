"""Tokens, letters, word pieces and typing slips, shared by training and checking."""

import random
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

MAX_LETTERS = 16
MAX_PIECES = 5

LETTERS: list[str] = [chr(c) for c in (*range(0x621, 0x63B), *range(0x641, 0x64B))]
LETTER_ID: dict[str, int] = {letter: i for i, letter in enumerate(LETTERS, start=1)}

# The single id of a token that isn't written in LETTERS.
DIGIT_ID, LATIN_ID, OTHER_ID = 37, 38, 39

# Diacritics, Quranic marks, tatweel, and the hamza and maddah marks of decomposed text.
_MARKS = r"\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06DC\u06DF-\u06E4\u06E7\u06E8\u06EA-\u06ED"
# LETTERS, and other Arabic-script letters so that a word holding one isn't cut into pieces.
_ARABIC = r"\u0620-\u063F\u0641-\u064A\u066E\u066F\u0671-\u06D3\u06D5\u06EE\u06EF\u06FA-\u06FC\u06FF"
# Invisible characters: joiners, direction controls, soft hyphen, byte order mark.
_HIDDEN = r"\u00AD\u061C\u200B-\u200F\u202A-\u202E\u2060\u2066-\u2069\uFEFF"

_TOKEN = re.compile(
    # An Arabic word. A hidden character inside it doesn't split it.
    rf"[{_ARABIC}{_MARKS}]+(?:[{_HIDDEN}]+[{_ARABIC}{_MARKS}]+)*"
    r"|[0-9\u0660-\u0669]+"
    r"|[A-Za-z\u00C0-\u024F][A-Za-z\u00C0-\u024F\u0300-\u036F]*"
    # Any other visible character, one at a time.
    rf"|[^\s{_HIDDEN}]"
)
_REMOVED = re.compile(rf"[{_MARKS}{_HIDDEN}]")


@dataclass(frozen=True)
class Token:
    """A word, number or symbol: `typed` is text[start:end], `word` is it composed and without marks."""

    start: int
    end: int
    typed: str
    word: str


def tokens(text: str) -> list[Token]:
    """Splits text into tokens. Offsets index the text exactly as given (it is not normalised first)."""
    found = []
    for match in _TOKEN.finditer(text):
        typed = match.group()
        word = _REMOVED.sub("", unicodedata.normalize("NFC", typed))
        if word:  # marks standing on their own are nothing to read
            found.append(Token(match.start(), match.end(), typed, word))
    return found


def _is_arabic(word: str) -> bool:
    return all(c in LETTER_ID for c in word)


def is_checkable(token: Token) -> bool:
    """True for an Arabic word of 2 to MAX_LETTERS letters, typed without marks or hidden characters."""
    return (
        unicodedata.normalize("NFC", token.typed) == token.word
        and 2 <= len(token.word) <= MAX_LETTERS
        and _is_arabic(token.word)
    )


def letter_ids(word: str) -> list[int]:
    """The ids of a word's first MAX_LETTERS letters, or one id for a token that isn't Arabic."""
    if _is_arabic(word):
        return [LETTER_ID[c] for c in word[:MAX_LETTERS]]
    if word[0].isdigit():
        return [DIGIT_ID]
    return [LATIN_ID if word[0].isalpha() else OTHER_ID]


class Pieces:
    """bert-mini-arabic's word pieces for a single word."""

    def __init__(self, vocab: Path) -> None:
        self._vocab: dict[str, int] = {}
        for i, line in enumerate(vocab.read_text(encoding="utf-8").split("\n")):
            if line:
                self._vocab.setdefault(line, i)
        self._unknown = (self._vocab["[UNK]"],)
        self.ids = lru_cache(maxsize=300_000)(self._ids)

    def _ids(self, word: str) -> tuple[int, ...]:
        """Longest-match pieces of the word, at most MAX_PIECES, ignoring hamza and other marks."""
        decomposed = unicodedata.normalize("NFD", word)
        plain = "".join(c for c in decomposed if unicodedata.category(c) != "Mn").lower()
        found: list[int] = []
        start = 0
        while start < len(plain):
            prefix = "##" if start else ""
            for end in range(len(plain), start, -1):
                piece = self._vocab.get(prefix + plain[start:end])
                if piece is not None:
                    break
            else:
                return self._unknown
            found.append(piece)
            start = end
        return tuple(found[:MAX_PIECES]) or self._unknown


# Letters that differ only in their dots.
_SHAPE_GROUPS = ["بتثنيى", "جحخ", "دذ", "رز", "سش", "صض", "طظ", "عغ", "فق", "هة"]
_SAME_SHAPE = {c: [other for other in group if other != c] for group in _SHAPE_GROUPS for c in group}
_SHAPE_SHARE = 0.9

# The three letter rows of an Arabic keyboard. _GAP holds the place of a key that types two letters.
_GAP = "\0"
_KEY_ROWS = ["ضصثقفغعهخحجد", "شسيبلاتنمكط", f"ئءؤر{_GAP}ىةوزظ"]


def _neighbour_keys() -> dict[str, list[str]]:
    """Each letter's neighbours: left and right in its row, and two keys in the row above or below."""
    pairs = []
    for r, row in enumerate(_KEY_ROWS):
        for i, key in enumerate(row):
            pairs += [(key, right) for right in row[i + 1 : i + 2]]
            if r:
                pairs += [(key, above) for above in _KEY_ROWS[r - 1][i : i + 2]]
    keys: dict[str, list[str]] = {}
    for a, b in pairs:
        if _GAP not in (a, b):
            keys.setdefault(a, []).append(b)
            keys.setdefault(b, []).append(a)
    return keys


_NEIGHBOURS = _neighbour_keys()


def slip(word: str, rng: random.Random) -> str:
    """The word with 1 to 3 wrong letters and the same length.

    Mostly a letter of the same shape with other dots, else a neighbouring key. No letter is changed
    twice. Returns the word unchanged when no letter can be changed (callers must handle that).
    """
    count = rng.choices((1, 2, 3), weights=(62, 33, 5))[0]
    letters = list(word)
    untouched = set(range(len(word)))
    for _ in range(count):
        same_shape = [i for i in sorted(untouched) if word[i] in _SAME_SHAPE]
        near_key = [i for i in sorted(untouched) if word[i] in _NEIGHBOURS]
        if same_shape and (rng.random() < _SHAPE_SHARE or not near_key):
            choices, positions = _SAME_SHAPE, same_shape
        elif near_key:
            choices, positions = _NEIGHBOURS, near_key
        else:
            break
        i = rng.choice(positions)
        letters[i] = rng.choice(choices[word[i]])
        untouched.remove(i)
    return "".join(letters)
