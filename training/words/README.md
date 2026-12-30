# The words the Arabic dictionary is missing

The Arabic checker's dictionary is tinyfix-ar's vocabulary: 94,165 correct
words. This list adds words that Arabic Wikipedia uses and the vocabulary
lacks. The choices and the measurements are in
`docs/agdr/AgDR-0034-missing-words.md`.

## Data card

| | |
|---|---|
| File | `words.gzip`: 269,345 words, one per line, sorted by code point, UTF-8, gzipped |
| Size | 846,690 bytes; 3,882,901 unpacked |
| SHA-256 | `566a12724d57da85a0d5a2ef4f225f9a1fd200bc09d1ddf69c0857c5f8376e35`; unpacked `a8495ce1054319ebd93384f7782d65a674412ea5835f5cfa703741874378cf45` |
| Licence | **CC BY-SA 4.0**, because it is taken from Arabic Wikipedia. The code in this folder is MIT |
| Source | The training text of the first typing-slips model: 5,712,008 sentences, half of the article text of `arwiki-20261201-pages-articles.xml.bz2` (see `training/slips/README.md` at `6887d51`). The pages kept for testing are not in it |
| Never used | The owner's texts, QALB, news and UN text, `eval/sets` |

**A word is in the list when all of these hold:**

- It is in at least 5 of the sentences.
- It has 3 to 20 Arabic letters.
- It is not in tinyfix-ar's `vocab.txt`, which also holds known misspellings.
- No commoner word differs from it only in hamza, `ة`/`ه` or `ى`/`ي`.
- No word one dot mistake away is more than 100 times as common.

## Known limits

- **Wikipedia's own mistakes.** The last two rules remove many, not all. A
  mistake that is in the list is no longer corrected by the speller, and the
  deep check needs to be surer of it.
- **Names.** Many of the words are names and foreign words. That is wanted
  for leaving them alone, but the deep check can now also suggest one.
- **Forms, not roots.** `البصاق` is known, `وبالبصاق` only if Wikipedia uses it.
- **Bound to the vocabulary.** If tinyfix-ar's `vocab.txt` changes, build it again.

## Rebuilding it

From the repository's root, with Python 3.11 and after steps 2 and 3 of
`training/slips/README.md` at `6887d51` (half of the text) and `npm run fetch-models`:

```bash
python training/words/build.py training/slips/.cache/wiki/half.txt.gz \
  apps/playground/public/models/ar/vocab.txt words.gzip
(cd training/words && python -m unittest discover -s tests -t .)
```

It takes about a minute. Compare the SHA-256 of the unpacked text: the gzip
bytes can differ on another zlib build.
