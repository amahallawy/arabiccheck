"""Tokens, letters, word pieces and typing slips, shared by training and checking."""

import random
import re
import sys
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

MAX_LETTERS = 16
MAX_PIECES = 5
_MAX_PIECE_WORD = 100  # as the browser: a longer word is unknown

LETTERS: list[str] = [chr(c) for c in (*range(0x621, 0x63B), *range(0x641, 0x64B))]
LETTER_ID: dict[str, int] = {letter: i for i, letter in enumerate(LETTERS, start=1)}

# The single id of a token that isn't written in LETTERS.
DIGIT_ID, LATIN_ID, OTHER_ID = 37, 38, 39

def _character_kind(char: str) -> str | None:
    """How a character behaves inside an Arabic word: "mark", "hidden", "letter", or None if it ends one."""
    category = unicodedata.category(char)
    if category.startswith("M") or char == "\u0640":  # combining marks, variation selectors, tatweel
        return "mark"
    if category == "Cf":  # joiners, direction controls, soft hyphen, byte order mark
        return "hidden"
    if category.startswith("L") and unicodedata.name(char, "").startswith("ARABIC "):
        return "letter"  # including presentation forms and letters Arabic doesn't use
    return None


def _character_classes() -> dict[str, str]:
    """A regex character class body for each kind, built from the Unicode database."""
    ranges: dict[str, list[list[int]]] = {"mark": [], "hidden": [], "letter": []}
    for code in range(sys.maxunicode + 1):
        kind = _character_kind(chr(code))
        if kind is None:
            continue
        found = ranges[kind]
        if found and found[-1][1] == code - 1:
            found[-1][1] = code
        else:
            found.append([code, code])
    return {kind: "".join(rf"\U{a:08x}-\U{b:08x}" for a, b in found) for kind, found in ranges.items()}


_CLASSES = _character_classes()
_MARKS, _HIDDEN = _CLASSES["mark"], _CLASSES["hidden"]
_IN_WORD = _CLASSES["letter"] + _MARKS

_TOKEN = re.compile(
    # An Arabic word. Nothing that can sit inside it splits it, so no part of a word stands alone.
    rf"[{_IN_WORD}]+(?:[{_HIDDEN}]+[{_IN_WORD}]+)*"
    r"|[0-9\u0660-\u0669]+"
    rf"|[A-Za-z\u00C0-\u024F][A-Za-z\u00C0-\u024F{_MARKS}]*"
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
    first = word[0]
    if first.isdigit():
        return [DIGIT_ID]
    is_latin = first.isalpha() and "LATIN " in unicodedata.name(first, "")
    return [LATIN_ID if is_latin else OTHER_ID]


class Pieces:
    """bert-mini-arabic's word pieces for a single word."""

    def __init__(self, vocab: Path) -> None:
        self._vocab: dict[str, int] = {}
        for i, line in enumerate(vocab.read_text(encoding="utf-8").split("\n")):
            if line:
                self._vocab.setdefault(line, i)
        self._unknown = (self._vocab["[UNK]"],)
        self._add_cache()

    def _add_cache(self) -> None:
        self.ids = lru_cache(maxsize=300_000)(self._ids)

    def __getstate__(self) -> dict:
        """The cache can't be pickled (DataLoader workers on Windows need to), so it is left out."""
        return {name: value for name, value in self.__dict__.items() if name != "ids"}

    def __setstate__(self, state: dict) -> None:
        self.__dict__.update(state)
        self._add_cache()

    def _ids(self, word: str) -> tuple[int, ...]:
        """Longest-match pieces of the word, at most MAX_PIECES, ignoring hamza and other marks.

        Cleans the word as packages/checker-ar/src/wordpiece.ts does.
        """
        kept = "".join(c for c in word if c != "\ufffd" and not unicodedata.category(c).startswith("C"))
        decomposed = unicodedata.normalize("NFD", kept)
        plain = "".join(c for c in decomposed if unicodedata.category(c) != "Mn").lower()
        if len(plain) > _MAX_PIECE_WORD:
            return self._unknown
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

# Letters many writers mix up because they sound alike to them: what may be typed for each. These get a share of
# their own of the slipped words that have one, since swaps by shape would never make them.
_SOUND_SWAPS = {
    "ت": "ط", "ط": "ت", "د": "ض", "ض": "ظد", "ظ": "ضز", "ذ": "ز", "ز": "ذ",
    "س": "صث", "ص": "س", "ث": "س", "ق": "ك", "ك": "ق",
}
_END_SOUND_SWAPS = {"ة": "ت", "ت": "ة", "ى": "ا"}  # alike only as a word's last letter
_SOUND_SHARE = 0.35
_TWO_SOUNDS_SHARE = 0.1  # of those, two letters are swapped if there are two

# Who spells by ear often also leaves out hamza and the dots of a final ة. Only ever along with a swap by ear:
# hamza alone is the fast check's.
_CARELESS_SHARE = 0.3
_CARELESS = str.maketrans("أإآؤئة", "اااويه")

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


def _slip_by_ear(word: str, sounds: dict[int, str], rng: random.Random) -> str:
    """The word with one or two letters typed as they sound. `sounds` is what each position may become."""
    count = 2 if len(sounds) > 1 and rng.random() < _TWO_SOUNDS_SHARE else 1
    swapped = {i: rng.choice(sounds[i]) for i in rng.sample(sorted(sounds), count)}
    careless = rng.random() < _CARELESS_SHARE
    return "".join(swapped.get(i) or (c.translate(_CARELESS) if careless else c) for i, c in enumerate(word))


def slip(word: str, rng: random.Random) -> str:
    """The word with 1 to 3 wrong letters and the same length.

    Mostly a letter of the same shape with other dots, else a neighbouring key. No letter is changed
    twice. A word with letters that sound like others is often slipped by ear instead. Returns the word
    unchanged when no letter can be changed (callers must handle that).
    """
    sounds = {i: _SOUND_SWAPS[c] for i, c in enumerate(word) if c in _SOUND_SWAPS}
    if word and word[-1] in _END_SOUND_SWAPS:
        sounds[len(word) - 1] = sounds.get(len(word) - 1, "") + _END_SOUND_SWAPS[word[-1]]
    if sounds and rng.random() < _SOUND_SHARE:
        return _slip_by_ear(word, sounds, rng)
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
