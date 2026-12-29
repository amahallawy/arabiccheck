"""The rules that turn the model's letter probabilities into suggestions and blocks.

A word's `logprobs` has one row per letter position and one column per letter id (column 0 is never a letter).
"""

import heapq
import math
from dataclasses import dataclass

import numpy as np

from text import LETTER_ID, LETTERS, MAX_LETTERS, Token

_PART_ENDS = frozenset(".!?؟؛")
_PART_MIN_TOKENS = 12
_PART_MAX_TOKENS = 60

_BEAM_WIDTH = 60
_LETTERS_PER_POSITION = 6

# The person rule: `changesPerson` in packages/checker-ar/src/slips.ts, with the same letters and clitics.
_PREFIX_LETTERS = frozenset("يتنأ")
_CLITICS = frozenset(["", "و", "ف", "ل", "س", "وس", "فس", "ول", "فل", "ولي", "ب"])

_HAMZA_LETTERS = frozenset("ءأإآؤئ")
_TAA_YAA_FOLD = str.maketrans({"ة": "ه", "ى": "ي"})
_HAMZA_FOLD = str.maketrans({"أ": "ا", "إ": "ا", "آ": "ا", "ؤ": "و", "ئ": "ي"})


@dataclass(frozen=True)
class Levels:
    """The leads at which a word is added, added when it changes a verb's person, and blocked."""

    add: float
    person: float
    block: float


def parts(tokens: list[Token]) -> list[list[Token]]:
    """The tokens in pieces the model reads one at a time.

    A part ends at sentence punctuation once it has 12 tokens, and at 60 tokens in any case.
    """
    found: list[list[Token]] = []
    part: list[Token] = []
    for token in tokens:
        part.append(token)
        ends_sentence = token.word in _PART_ENDS and len(part) >= _PART_MIN_TOKENS
        if ends_sentence or len(part) >= _PART_MAX_TOKENS:
            found.append(part)
            part = []
    if part:
        found.append(part)
    return found


def lead(typed: str, other: str, logprobs: np.ndarray) -> float:
    """How much likelier the model finds `other` than `typed`, two Arabic words of the same length."""
    return float(
        sum(
            logprobs[i, LETTER_ID[new]] - logprobs[i, LETTER_ID[old]]
            for i, (old, new) in enumerate(zip(typed, other, strict=True))
        )
    )


def best_word(word: str, logprobs: np.ndarray, dictionary: set[str]) -> tuple[str | None, float]:
    """The likeliest dictionary word, other than `word`, of the same length, and its lead over `word`.

    A beam search over each position's likeliest letters. `word` must be checkable (`text.is_checkable`).
    Returns (None, -inf) when the search finds no dictionary word.
    """
    scores = logprobs[: len(word), 1 : len(LETTERS) + 1]
    likeliest = np.argsort(-scores, axis=1)[:, :_LETTERS_PER_POSITION]
    beam = [(0.0, "")]
    for row, columns in zip(scores.tolist(), likeliest.tolist()):
        longer = ((total + row[c], start + LETTERS[c]) for total, start in beam for c in columns)
        beam = heapq.nlargest(_BEAM_WIDTH, longer)
    for _, other in beam:
        if other != word and other in dictionary:
            return other, lead(word, other, logprobs)
    return None, -math.inf


def _differ_only_in_taa_or_yaa(typed: str, other: str) -> bool:
    return typed.translate(_TAA_YAA_FOLD) == other.translate(_TAA_YAA_FOLD)


def _differ_only_in_spelling_variants(typed: str, other: str) -> bool:
    """True when each letter that differs does so only in its hamza, in ة/ه or in ى/ي."""

    def same(a: str, b: str) -> bool:
        if a in _HAMZA_LETTERS and b in _HAMZA_LETTERS:
            return True
        a, b = (c.translate(_TAA_YAA_FOLD).translate(_HAMZA_FOLD) for c in (a, b))
        return a == b

    return all(map(same, typed, other))


def _differ_only_in_dad_and_za(typed: str, other: str) -> bool:
    """True when each letter that differs is ض typed for ظ, or ظ for ض."""
    return all(a == b or {a, b} == {"ض", "ظ"} for a, b in zip(typed, other, strict=True))


def _changes_person(typed: str, other: str) -> bool:
    """True when an imperfect prefix (ي ت ن أ) is swapped for another right after an optional clitic."""
    return any(
        old != new and old in _PREFIX_LETTERS and new in _PREFIX_LETTERS and typed[:i] in _CLITICS
        for i, (old, new) in enumerate(zip(typed, other, strict=True))
    )


def adds(typed: str, other: str, lead: float, dictionary: set[str], levels: Levels) -> bool:
    """Whether to suggest `other`, a dictionary word of the same length, for a word the fast check left alone."""
    if typed in dictionary and _differ_only_in_taa_or_yaa(typed, other):
        return False
    return lead >= (levels.person if _changes_person(typed, other) else levels.add)


def blocks(typed: str, replacement: str, logprobs: np.ndarray, levels: Levels) -> bool:
    """Whether to drop the fast check's change because the model much prefers the typed word.

    Only same-length letter changes to words of 2 to MAX_LETTERS letters can be blocked, and never ones of
    hamza, ة/ه or ى/ي alone. Nor ones that only swap ض and ظ: as with hamza, the model never saw that
    confusion in training, and it blocked nine correct fixes in ar-errors.
    """
    if len(typed) != len(replacement) or not 2 <= len(typed) <= MAX_LETTERS:
        return False
    if not all(c in LETTER_ID for c in typed + replacement):
        return False
    if _differ_only_in_spelling_variants(typed, replacement) or _differ_only_in_dad_and_za(typed, replacement):
        return False
    return lead(typed, replacement, logprobs) <= -levels.block
