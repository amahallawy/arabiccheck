# The typing-slips model for Arabic

A small model that reads a sentence and says, for each letter, which letter
should be there. It is trained on correct Arabic with made-up slips. The design
is `docs/design/arabic-slips.md`; the choices and the measurements are in
`docs/agdr/AgDR-0031-slips-model.md`.

**Status:** published as `slips-int8.onnx` in the release
`model-arabiccheck-slips-1`, and used by the Arabic checker as its deep check
since #81 (`docs/agdr/AgDR-0032-slips-in-checker.md`).

## Data card

| | |
|---|---|
| Model | One vector per word, from its word pieces and letters, through bert-mini-arabic's four layers, then a head that predicts the right letter at each position. 12.2 million parameters |
| Licence | **CC BY-SA 4.0** for the model file, because it learns from Arabic Wikipedia. The code in this folder is MIT |
| Starting weights | `asafaya/bert-mini-arabic` at revision `aa66a0dafdb30f08882b4f0603a81c74af3d7ba1`, MIT, Copyright (c) 2020 Ali Safaya ([alisafaya/Arabic-BERT](https://github.com/alisafaya/Arabic-BERT)). See `training/deep-check/README.md` |
| Training text | Arabic Wikipedia, `arwiki-20261201-pages-articles.xml.bz2` from https://dumps.wikimedia.org/arwiki/20261201/ (2,049,900,829 bytes, SHA-1 `58d5d34c2a0de14bc913d610fb721a28eb343861`), CC BY-SA 4.0 |
| Never used for training | The owner's texts, QALB, news and UN text, `eval/sets` |
| Left out | The 3,196 page IDs in `training/known-words/exclude-pages.txt`, kept for testing. 3,195 of them were article pages in this dump |
| Pages read | 1,337,940 article pages (namespace 0, no redirects, without the excluded ones) |
| Text | Half of the prose sentences, chosen with seed 1: 5,712,008 sentences, 122,061,161 space-separated words, 136,848,535 tokens with punctuation and numbers. Diacritics, tatweel and direction marks removed. SHA-256 of the unpacked text `ddd1e9b09b210a71bbf6f62369c3f6ec3cd631c7a93451d614586bc2150dac29` |
| Held out | The last 4,000 sentences |
| Output | `weights.onnx` (released as `slips-int8.onnx`), 14,581,057 bytes, SHA-256 `1f663979dd64b927bc7f995ecf35aa81487360c917cecb77a61cc781e2676ddb`. ONNX opset 17, standard operators only |
| Compression | The word embeddings are int8 with one scale per row, and the four layers' matrices int8 with one scale per output channel. Both are turned back into 32-bit when the model is loaded. Everything else is 32-bit |

### Slips

A slipped word has 1, 2 or 3 wrong letters (62%, 33%, 5%) and keeps its
length. For each wrong letter, 90% of the time it is a letter of the same shape
with other dots, else a neighbouring key. The groups are `بتثنيى`, `جحخ`, `دذ`,
`رز`, `سش`, `صض`, `طظ`, `عغ`, `فق` and `هة`. They are general, not taken from
anyone's texts. A word typed with marks or hidden characters is never slipped.

Of the sentences, 25% get no slips. In 40% of them each word is slipped with a
chance drawn between 2% and 15%, and in 35% between 15% and 50%.

### Training settings

| | |
|---|---|
| Steps, seed | 63,000 steps, seed 1, 2 loader workers, one uninterrupted run |
| Batch | At most 6,000 words, padding included |
| Optimiser | AdamW, weight decay 0.01, gradients clipped at 1.0. Peak rate 3e-4 for the pretrained weights, 1e-3 for the new ones |
| Schedule | 1,000 steps of linear warm-up, then a cosine fall to no lower than 2% of the peak |
| Loss | All slipped words and a random 30% of the correct ones. A slipped word weighs 3 and a sampled correct word 1/0.3, so on average a slipped word counts three times a correct one. A side task predicts the word's piece, at 0.1 of the weight; it is not in the file |
| Time | 8,851 s on the owner's graphics card (GTX 1660 SUPER), 32-bit throughout |
| Libraries | Python 3.11.9, PyTorch 2.16.0 (CUDA 13.2), numpy 2.4.6, safetensors 0.8.0; onnx 1.24.0 and onnxruntime 1.32.0 for the file (`requirements.txt`) |

On the 4,000 held-out Wikipedia sentences, with made slips, at full size: 80.7%
of slips fixed and 5.2% changed to the wrong word at 0.5 false alarms per 1,000
words. This is the model alone, with no dictionary and none of the rules below.

## Levels and results

These are the levels and figures measured when the model was trained. The
checker's own levels are lower for a word that is not in the dictionary; they
and their results are in `docs/agdr/AgDR-0032-slips-in-checker.md`.

A word's **lead** is how much likelier the model finds another word than the
typed one (the difference of their log-probabilities). The other word is the
likeliest one of the same length among tinyfix-ar's valid words.

| Level | Lead | What happens at it |
|---|---|---|
| Add | 4.5 | A word the fast check left alone is suggested |
| Verb person | 4.5 | The same, when the change swaps a verb's person |
| Block | 5.5 | A fast-check change is dropped, because the typed word is that much likelier. The checker uses 3 (AgDR-0033) |

The loosest whole levels that met every limit were 4, 4 and 6. Each was then
moved 0.5 to the cautious side.

A fast-check change that only changes hamza, `ة`/`ه` or `ى`/`ي`, or only swaps
`ض` and `ظ`, is never blocked. A change of `ة`/`ه` or `ى`/`ي` alone is added
only when the typed word is not in the dictionary.

The compressed file with the fast check at these levels, simulated outside the
extension:

| Set | Fixed | Precision | False alarms |
|---|---|---|---|
| `ar-owner-1000` | 213 of 325 (66%) | 96% | 1 |
| `ar-owner-text` | 574 of 676 (85%) | 98% | 0 |
| `ar-errors` | 169 of 209 (81%) | 97% | 0 |
| `ar-clean` | | | 0 |
| `ar-confusables` | | | 0 |
| News and UN text, 55,533 words | 361 fixes, 40 wrong fixes | 80% | 49, or 0.89 per 1,000 correct words |

The news and UN figures count fast-check and model changes together. **Claude
judged those changes (497 labels), not a native reader**, and the same text was
used to choose the levels, so it is not a fresh test. A fresh text typed by the
owner is tried at the very end of the design's work.

The feminine forms in `tests/feminine.json` (such as `أنتي` and `ذهبتي`) get no
lead above 0, at full size or compressed.

## Memory: one goal missed

Measured at training time with a browser bench that is in Git at `41be0cb`. In
the extension itself the new model uses less memory than the old one
(AgDR-0032).

The model had to use no more memory than today's deep check. **With the models
loaded it uses more: 361 MB against 328 MB**, in a bare browser test page
(medians of 3 rounds; all three runs with this model above all three of today's).
After 10 checks it uses less (376 against 402 MB), and both times measured are
lower. The test page holds a second copy of the dictionary for the new model, so
its figure is slightly too high. The owner accepted the higher loaded memory for
this model (2026-12-29), and is still asked before 0.3.0 is released if the
extension reaches 300 MB.

## Known limits

- **Same length only.** It replaces letters. It can't fix a missing, extra or
  swapped letter, or words joined or split.
- **Hamza is not trained.** Hamza mistakes are left to the fast check.
- **`ض` and `ظ` are not trained** as a confusion. The model blocked nine correct
  fast-check fixes of this kind in `ar-errors`, so such changes are never
  blocked (owner decision, 2026-12-29). The rule was found by looking at that
  set's misses, so its 81% is somewhat flattering. The news, UN and owner texts
  hold no `ض`/`ظ` fast-check change, so they say nothing about the false alarms
  the rule lets through. The next training should include these slips.
- **Proper names** can be turned into dictionary words. In news text, the
  model offered `قرصان` for the name `قرضاي` at an adding level of 4. At 4.5
  that one is gone, but nothing stops another name.
- **A rarer correct word** can be turned into a commoner one. At the chosen
  levels it offered `البعض` for `البغض` in news text.
- **Only words of 2 to 16 Arabic letters** are checked, and only against
  dictionary words. A word typed with diacritics or tatweel is not checked.

## Rebuilding it

Run from the repository's root in Git Bash, with `python` meaning Python 3.11
in a virtual environment that has `requirements.txt` (install PyTorch from its
CUDA index first, as that file says). The fast check and the dictionary also
need `npm ci`, `npm run build` and `npm run fetch-models`.

Steps 1 to 5 work from a clone. Step 6 also reads news and UN text and hand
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
    training/slips/.cache/wiki/half.txt.gz --keep 0.5 --seed 1
python training/slips/encode.py training/slips/.cache/wiki/half.txt.gz

# 4. Training, in one uninterrupted run
python training/slips/train.py --steps 63000 --seed 1 --workers 2 --out training/slips/.cache/run1

# 5. The compressed file (--method full writes the uncompressed one)
python training/slips/export.py training/slips/.cache/run1/model.pt --method A \
  --out training/slips/.cache/final/weights.onnx
python training/slips/golden.py training/slips/.cache/final/weights.onnx

# 6. The simulation: the fast check's changes, then the model and the rules
node training/slips/fast-check.ts training/slips/.cache/calibration training/slips/.cache/fast-calibration.json
python training/slips/simulate.py training/slips/.cache/final/weights.onnx \
  training/slips/.cache/fast-calibration.json training/slips/.cache/labels.json \
  --add 4.5 --person 4.5 --block 5.5      # --sweep tries the levels

# 7. Tests
python -m unittest discover -s training/slips/tests -t training/slips
```

What a rebuild does not give back:

- **A resumed run.** `--resume` carries on a stopped run, but draws new batches
  after the checkpoint. Only an uninterrupted run can be repeated closely; the
  measured model came from one.
- **The same bytes of weights.** The seed fixes the first weights, the batches
  and the slips, but even two uninterrupted runs on a graphics card differ a
  little, so the file's SHA-256 and `tests/golden.json` change.
- **The same `half.txt.gz` bytes** on another zlib build. Compare the SHA-256
  of the unpacked text, which `extract.py` prints.
- **Step 6's news and UN figures.** Their text and the hand labels are not
  committed. The text is 55,500 words of `Helsinki-NLP/news_commentary` and `Helsinki-NLP/un_pc`
  (`ar-en`), for evaluation only.

`tests/golden.json` holds, for 20 made-up sentences, each word's likeliest
other word and its lead from the file above.
`packages/checker-ar/test/slips.test.ts` holds the browser's code to it.
