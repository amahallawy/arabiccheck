# The typing-slips model for Arabic

A small model that reads a sentence and says, for each letter, which letter
should be there. It is trained on correct Arabic with made-up slips. The design
is `docs/design/arabic-slips.md`; the choices and the measurements are in
`docs/agdr/AgDR-0031-slips-model.md`.

**Status:** this card is for the third model (#89,
`docs/agdr/AgDR-0036-sound-alike-slips.md`), `slips-int8.onnx` in the release
`model-arabiccheck-slips-3`. The Arabic checker uses it as its deep check. It
was trained on from the second, `model-arabiccheck-slips-2`, whose own card is in
Git at `26b6c3c`. That one was trained on from the first, whose card is at
`6887d51`.

## Data card

| | |
|---|---|
| Model | One vector per word, from its word pieces and letters, through bert-mini-arabic's four layers and two added ones, then a head that predicts the right letter at each position. 13.8 million parameters |
| Licence | **CC BY-SA 4.0** for the model file, because it learns from Arabic Wikipedia. The code in this folder is MIT |
| Starting weights | The second model's full-size weights (SHA-256 `3aeb967b133ac499179c6202971655aeb123ecf52c546c2513c34dca027a893b`), trained from the first model's (`3aad183244dd9f1535203a52c78dfc2f043b057e79837311a60c3974b114ff75`), themselves trained from `asafaya/bert-mini-arabic` at revision `aa66a0dafdb30f08882b4f0603a81c74af3d7ba1`, MIT, Copyright (c) 2020 Ali Safaya ([alisafaya/Arabic-BERT](https://github.com/alisafaya/Arabic-BERT)). See `training/deep-check/README.md` |
| Training text | Arabic Wikipedia, `arwiki-20261201-pages-articles.xml.bz2` from https://dumps.wikimedia.org/arwiki/20261201/ (2,049,900,829 bytes, SHA-1 `58d5d34c2a0de14bc913d610fb721a28eb343861`), CC BY-SA 4.0 |
| Never used for training | The owner's texts, QALB, news and UN text, `eval/sets` |
| Left out | The 3,196 page IDs in `training/known-words/exclude-pages.txt`, kept for testing. 3,195 of them were article pages in this dump |
| Pages read | 1,337,940 article pages (namespace 0, no redirects, without the excluded ones) |
| Text | All the prose sentences: 11,424,349 sentences, 244,103,569 space-separated words, 273,671,196 tokens with punctuation and numbers. Diacritics, tatweel and direction marks removed. SHA-256 of the unpacked text `0764912076bed40a934e5a7d3a3cfaedd563c60415d7829fec5e67ba3fcaa7cb`. The second model learned from all of them too, the first from half |
| Held out | The last 4,000 sentences. Neither earlier model trained on any of them |
| Output | `slips-int8.onnx`, 14,068,071 bytes, SHA-256 `3095e298ad47bb2e466bf112a8e2fc8f63d889919a0834ed469bb11135c46c5d`. ONNX opset 17, standard operators only |
| Compression | Every large weight is int8: the word and position embeddings with one scale per row, the layers' and letter parts' weights with one scale per output channel. They are turned back into 32-bit when the model is loaded. The rest (biases, norms, the small letter tables) is 32-bit |

### Slips

Most slipped words have 1, 2 or 3 wrong letters (62%, 33%, 5%). Every one keeps
its length. For each wrong letter, 90% of the time it is a letter of the same shape
with other dots, else a neighbouring key. The groups are `بتثنيى`, `جحخ`, `دذ`,
`رز`, `سش`, `صض`, `طظ`, `عغ`, `فق` and `هة`. They are general, not taken from
anyone's texts. A word typed with marks or hidden characters is never slipped.

Letters that sound alike are swapped by ear, not by shape. Of the slipped words
that hold one, 35% are slipped this way instead:

| The right letter | May be typed |
|---|---|
| `ت`, `ط` | `ط`, `ت` |
| `د` | `ض` |
| `ض` | `ظ` or `د` |
| `ظ` | `ض` or `ز` |
| `ذ`, `ز` | `ز`, `ذ` |
| `س` | `ص` or `ث` |
| `ص`, `ث` | `س` |
| `ق`, `ك` | `ك`, `ق` |
| `ة`, `ت`, `ى` as the last letter | `ت`, `ة`, `ا` |

One letter is swapped, or two in 10% of the words that have two or more. In 30% of
these words the hamza (`أإآؤئ`) and the dots of `ة` are left out as well.

Of the sentences, 25% get no slips. In 40% of them each word is slipped with a
chance drawn between 2% and 15%, and in 35% between 15% and 50%.

### Training settings

| | |
|---|---|
| Steps, seed | 120,000 steps, seed 3, 2 loader workers, one uninterrupted run, after the first model's 63,000 steps and the second's 120,000 |
| Batch | At most 6,000 words, padding included |
| Optimiser | AdamW, weight decay 0.01, gradients clipped at 1.0. Peak rate 1.5e-4 for the bert-mini weights, 5e-4 for the rest of the first model, 3e-4 for the two layers the second model added |
| Schedule | 1,000 steps of linear warm-up, then a cosine fall to no lower than 2% of the peak |
| Loss | All slipped words and a random 30% of the correct ones. A slipped word weighs 3 and a sampled correct word 1/0.3, so on average a slipped word counts three times a correct one. A side task predicts the word's piece, at 0.1 of the weight; it is not in the file |
| Time | 23,570 s on the owner's graphics card (GTX 1660 SUPER), 32-bit throughout |
| Libraries | Python 3.11.9, PyTorch 2.16.0 (CUDA 13.2), numpy 2.4.6, safetensors 0.8.0; onnx 1.24.0 and onnxruntime 1.32.0 for the file (`requirements.txt`) |

On the 4,000 held-out Wikipedia sentences, with made slips, at full size and at
0.5 false alarms per 1,000 words:

| | Second model | This one |
|---|---|---|
| Slips fixed | 67.3% | **86.1%** |
| Changed to the wrong word | 8.7% | 3.8% |

This is the model alone, with no dictionary and none of the rules below. Both
are on these slips, which include the letters that sound alike; the second
model's own card says 82.7%, on slips without most of them.

## Levels and results

A word's **lead** is how much likelier the model finds another word than the
typed one (the difference of their log-probabilities). The other word is the
likeliest dictionary word of the same length. The checker's levels
(`packages/checker-ar/src/index.ts`, chosen in AgDR-0036):

| Level | Lead | What happens at it |
|---|---|---|
| Real word | 3.5 | A dictionary word the fast check left alone is suggested another |
| Not a word | 1.25 | The same, when the typed word is not in the dictionary |
| Verb person | 4 | The same, when the change swaps a verb's person |
| Block | 2 | A fast-check change is dropped, because the typed word is that much likelier |

A fast-check change that only changes hamza, `ة`/`ه` or `ى`/`ي` is never
blocked. A change of `ة`/`ه` or `ى`/`ي` alone is added only when the typed word
is not in the dictionary.

In the real checker, with the fast check (`npm run eval`):

| Set | Fixed | Precision | False alarms |
|---|---|---|---|
| `ar-owner-1000` | 254 of 325 (78.2%) | 95.5% | 1 |
| `ar-owner-text` | 609 of 676 (90.1%) | 96.8% | 0 |
| `ar-errors` | 174 of 209 (83.3%) | 97.2% | 0 |
| `ar-clean`, `ar-confusables` | | | 0 and 0 |
| Fresh news and UN text, 52,924 words | | | 29, or 0.55 per 1,000 |
| 1,170 held-out Wikipedia sentences, one letter swapped by ear in each | 1,040 (88.9%; 1,046 before AgDR-0039) | | |
| 380 of them, with the word's hamza or `ة` left out too | 323 (85.0%; 248 before AgDR-0037) | | |
| 600 held-out Wikipedia sentences, two neighbouring letters switched in one word | 306 (51.0%; 22 before AgDR-0039) | | |
| 300 held-out Wikipedia sentences, `م` typed for `ن` or `ن` for `م` | 190 (63.3%; 145 before AgDR-0039) | | |

**Claude judged the news and UN changes, not a native reader.** The levels were
chosen on the five sets, so those figures are somewhat flattering; the news and
UN text was new and run once. One level was made stricter after that run, which
changed nothing in it (AgDR-0036).

The feminine forms in `tests/feminine.json` (such as `أنتي` and `ذهبتي`) are
never flagged.

## Memory

The same as with the second model: 308–310 MB for the checker's process in the
extension, against 308–312 MB for the second, measured side by side (AgDR-0036).
An earlier measurement, made another way, gave 296–301 MB for the second and
275–282 MB for the first (AgDR-0035). The target is 300 MB, so the owner is
asked before 0.3.0 is released.

## Known limits

- **Same length only.** It replaces letters. It can't fix a missing or extra
  letter, or words joined or split.
- **Switched letters are not trained.** The checker puts them back and asks the
  model about the whole word (AgDR-0039). It doesn't ask about a typed word that
  is in the vocabulary, such as `مدنية` for `مدينة`.
- **Hamza alone is not trained.** A missing hamza was practised only together with
  a letter swapped by ear. Other hamza mistakes are left to the fast check.
- **Two kinds of mistake in one word.** With a letter swapped by ear and `ه` for
  `ة`, the model often fixes only the letter. The checker then lets the fast check
  put the `ة` right (AgDR-0037). A missing hamza gets no such second look: of the
  126 that miss only a hamza among the 380, it got 99 right and left 23 alone (before AgDR-0039), such as
  `الماخز` for `المآخذ`.
- **Proper names** can be turned into dictionary words. In news text, the model
  offers `للفوارق` for `للقوازق` (the Cossacks). Nothing stops another name.
- **A rarer correct word** can be turned into a commoner one. At the chosen
  levels it offered `ذلك` for `زلق` (slippery) in news text.
- **Only words of 2 to 16 Arabic letters** are checked, and only against
  dictionary words. A word typed with diacritics or tatweel is not checked.

## Rebuilding it

Run from the repository's root in Git Bash, with `python` meaning Python 3.11
in a virtual environment that has `requirements.txt` (install PyTorch from its
CUDA index first, as that file says). The fast check and the dictionary also
need `npm ci`, `npm run build` and `npm run fetch-models`.

**Train the first two models first.** Step 4 starts from the second one's
weights, which are not published. Check out `6887d51` and follow this file there,
up to its step 4, for `training/slips/.cache/run1`. Then do the same at `26b6c3c`
for `training/slips/.cache/run2`. The code since then makes other slips.

Steps 1 to 5 then work from a clone. Step 6 also reads news and UN text and hand
labels that are not committed. Without them, make empty ones first (this keeps
any files already there):

```bash
mkdir -p training/slips/.cache/calibration
for f in training/slips/.cache/calibration/{news,un}.json; do [ -e "$f" ] || echo '[]' > "$f"; done
[ -e training/slips/.cache/labels.json ] || echo '{}' > training/slips/.cache/labels.json
```

Step 6 then gives the figures for the five `ar-` sets, and none for news and UN
text.

```bash
# 1. The starting weights and vocabulary
python training/deep-check/fetch.py

# 2. The dump, and its SHA-1 (see the data card)
curl -LO https://dumps.wikimedia.org/arwiki/20261201/arwiki-20261201-pages-articles.xml.bz2
sha1sum arwiki-20261201-pages-articles.xml.bz2

# 3. The training text (extract.py needs only the standard library)
mkdir -p training/slips/.cache/wiki training/slips/.cache/final
bzcat arwiki-20261201-pages-articles.xml.bz2 |
  python training/slips/extract.py training/known-words/exclude-pages.txt \
    training/slips/.cache/wiki/full.txt.gz --keep 1 --seed 1
python training/slips/encode.py training/slips/.cache/wiki/full.txt.gz --out training/slips/.cache/data-full

# 4. Training, in one uninterrupted run, on from the second model's weights
# (--added-layers 2 is its size: no more layers are added)
python training/slips/train.py --steps 120000 --seed 3 --workers 2 --data training/slips/.cache/data-full \
  --start training/slips/.cache/run2/model.pt --added-layers 2 --out training/slips/.cache/run3

# 5. The compressed file (--method full writes the uncompressed one)
python training/slips/export.py training/slips/.cache/run3/model.pt --method A \
  --out training/slips/.cache/final/slips-int8.onnx
python training/slips/golden.py training/slips/.cache/final/slips-int8.onnx

# 6. The simulation: the fast check's changes, then the model and the rules
node training/slips/fast-check.ts training/slips/.cache/calibration training/slips/.cache/fast-calibration.json
python training/slips/simulate.py training/slips/.cache/final/slips-int8.onnx \
  training/slips/.cache/fast-calibration.json training/slips/.cache/labels.json \
  --add 3.5 --person 4 --block 2      # --sweep tries the levels

# 7. Tests
python -m unittest discover -s training/slips/tests -t training/slips
```

The simulation has one level for adding, real word or not, so its figures differ
a little from the checker's.

What a rebuild does not give back:

- **The earlier models' exact weights,** which step 4 starts from.
- **A resumed run.** `--resume` carries on a stopped run, but draws new batches
  after the checkpoint. Only an uninterrupted run can be repeated closely; the
  measured model came from one.
- **The same bytes of weights.** The seed fixes the first weights, the batches
  and the slips, but even two uninterrupted runs on a graphics card differ a
  little, so the file's SHA-256 and `tests/golden.json` change.
- **The same `full.txt.gz` bytes** on another zlib build. Compare the SHA-256
  of the unpacked text, which `extract.py` prints.
- **Step 6's news and UN figures.** Their text and the hand labels are not
  committed. The text is 55,500 words of `Helsinki-NLP/news_commentary` and `Helsinki-NLP/un_pc`
  (`ar-en`), for evaluation only.

`tests/golden.json` holds, for 20 made-up sentences, each word's likeliest
other word and its lead from the file above.
`packages/checker-ar/test/slips.test.ts` holds the browser's code to it.
