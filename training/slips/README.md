# The typing-slips model for Arabic

A small model that reads a sentence and says, for each letter, which letter
should be there. It is trained on correct Arabic with made-up slips. The design
is `docs/design/arabic-slips.md`; the choices and the measurements are in
`docs/agdr/AgDR-0031-slips-model.md`.

**Status:** this card is for the second model (#87,
`docs/agdr/AgDR-0035-stronger-slips-model.md`), `slips-int8.onnx` in the release
`model-arabiccheck-slips-2`. The Arabic checker uses it as its deep check. It
was trained on from the first, `model-arabiccheck-slips-1`, whose own card is in
Git at `6887d51`.

## Data card

| | |
|---|---|
| Model | One vector per word, from its word pieces and letters, through bert-mini-arabic's four layers and two added ones, then a head that predicts the right letter at each position. 13.8 million parameters |
| Licence | **CC BY-SA 4.0** for the model file, because it learns from Arabic Wikipedia. The code in this folder is MIT |
| Starting weights | The first model's full-size weights (SHA-256 `3aad183244dd9f1535203a52c78dfc2f043b057e79837311a60c3974b114ff75`), themselves trained from `asafaya/bert-mini-arabic` at revision `aa66a0dafdb30f08882b4f0603a81c74af3d7ba1`, MIT, Copyright (c) 2020 Ali Safaya ([alisafaya/Arabic-BERT](https://github.com/alisafaya/Arabic-BERT)). See `training/deep-check/README.md` |
| Training text | Arabic Wikipedia, `arwiki-20261201-pages-articles.xml.bz2` from https://dumps.wikimedia.org/arwiki/20261201/ (2,049,900,829 bytes, SHA-1 `58d5d34c2a0de14bc913d610fb721a28eb343861`), CC BY-SA 4.0 |
| Never used for training | The owner's texts, QALB, news and UN text, `eval/sets` |
| Left out | The 3,196 page IDs in `training/known-words/exclude-pages.txt`, kept for testing. 3,195 of them were article pages in this dump |
| Pages read | 1,337,940 article pages (namespace 0, no redirects, without the excluded ones) |
| Text | All the prose sentences: 11,424,349 sentences, 244,103,569 space-separated words, 273,671,196 tokens with punctuation and numbers. Diacritics, tatweel and direction marks removed. SHA-256 of the unpacked text `0764912076bed40a934e5a7d3a3cfaedd563c60415d7829fec5e67ba3fcaa7cb`. The first model learned from half of them |
| Held out | The last 4,000 sentences. The first model did not train on any of them either |
| Output | `slips-int8.onnx`, 14,068,071 bytes, SHA-256 `d306e776845cb481964cadb7757727188a6e4f86d6ca62d3285be80db2fff23c`. ONNX opset 17, standard operators only |
| Compression | Every large weight is int8: the word and position embeddings with one scale per row, the layers' and letter parts' weights with one scale per output channel. They are turned back into 32-bit when the model is loaded. The rest (biases, norms, the small letter tables) is 32-bit |

### Slips

A slipped word has 1, 2 or 3 wrong letters (62%, 33%, 5%) and keeps its
length. For each wrong letter, 90% of the time it is a letter of the same shape
with other dots, else a neighbouring key. The groups are `بتثنيى`, `جحخ`, `دذ`,
`رز`, `سش`, `صض`, `طظ`, `عغ`, `فق` and `هة`. They are general, not taken from
anyone's texts. A word typed with marks or hidden characters is never slipped.

`ض` and `ظ` are swapped by ear, not by shape. Of the slipped words that hold
one, 25% get that single swap and nothing else.

Of the sentences, 25% get no slips. In 40% of them each word is slipped with a
chance drawn between 2% and 15%, and in 35% between 15% and 50%.

### Training settings

| | |
|---|---|
| Steps, seed | 120,000 steps, seed 2, 2 loader workers, one uninterrupted run, after the first model's 63,000 steps |
| Batch | At most 6,000 words, padding included |
| Optimiser | AdamW, weight decay 0.01, gradients clipped at 1.0. Peak rate 1.5e-4 for the bert-mini weights, 5e-4 for the rest of the first model, 3e-4 for the two added layers, which change nothing at step 0 |
| Schedule | 1,000 steps of linear warm-up, then a cosine fall to no lower than 2% of the peak |
| Loss | All slipped words and a random 30% of the correct ones. A slipped word weighs 3 and a sampled correct word 1/0.3, so on average a slipped word counts three times a correct one. A side task predicts the word's piece, at 0.1 of the weight; it is not in the file |
| Time | 22,244 s on the owner's graphics card (GTX 1660 SUPER), 32-bit throughout |
| Libraries | Python 3.11.9, PyTorch 2.16.0 (CUDA 13.2), numpy 2.4.6, safetensors 0.8.0; onnx 1.24.0 and onnxruntime 1.32.0 for the file (`requirements.txt`) |

On the 4,000 held-out Wikipedia sentences, with made slips, at full size and at
0.5 false alarms per 1,000 words:

| | First model | This one |
|---|---|---|
| Slips fixed | 76.8% | **82.7%** |
| Changed to the wrong word | 4.8% | 4.2% |

This is the model alone, with no dictionary and none of the rules below. The
first model's 76.8% is on these sentences and slips, which include `ض`/`ظ`; its
own card says 80.7%, on others.

## Levels and results

A word's **lead** is how much likelier the model finds another word than the
typed one (the difference of their log-probabilities). The other word is the
likeliest dictionary word of the same length. The checker's levels
(`packages/checker-ar/src/index.ts`, chosen in AgDR-0035):

| Level | Lead | What happens at it |
|---|---|---|
| Real word | 4 | A dictionary word the fast check left alone is suggested another |
| Not a word | 1 | The same, when the typed word is not in the dictionary |
| Verb person | 4.5 | The same, when the change swaps a verb's person |
| Block | 2 | A fast-check change is dropped, because the typed word is that much likelier |

A fast-check change that only changes hamza, `ة`/`ه` or `ى`/`ي` is never
blocked. A change of `ة`/`ه` or `ى`/`ي` alone is added only when the typed word
is not in the dictionary.

In the real checker, with the fast check (`npm run eval`):

| Set | Fixed | Precision | False alarms |
|---|---|---|---|
| `ar-owner-1000` | 250 of 325 (76.9%) | 95.8% | 1 |
| `ar-owner-text` | 614 of 676 (90.8%) | 97.6% | 0 |
| `ar-errors` | 172 of 209 (82.3%) | 97.2% | 0 |
| `ar-clean`, `ar-confusables` | | | 0 and 0 |
| Fresh news and UN text, 53,944 words | | | 24, or 0.44 per 1,000 |

**Claude judged the news and UN changes, not a native reader.** The levels were
chosen on the five sets, so those figures are somewhat flattering; the news and
UN text was new and run once. A fresh text typed by the owner is tried at the
very end of the design's work.

The feminine forms in `tests/feminine.json` (such as `أنتي` and `ذهبتي`) are
never flagged.

## Memory

The checker's process takes 296–301 MB with this model in the extension, against
275–282 MB with the first (AgDR-0035). The target is 300 MB, so the owner is
asked before 0.3.0 is released.

## Known limits

- **Same length only.** It replaces letters. It can't fix a missing, extra or
  swapped letter, or words joined or split.
- **Hamza is not trained.** Hamza mistakes are left to the fast check.
- **Proper names** can be turned into dictionary words. In news text, the
  model offers `قرصان` (pirate) for the name `قرضاي`, and `للفوارق` for
  `للقوازق` (the Cossacks). Nothing stops another name.
- **A rarer correct word** can be turned into a commoner one. At the chosen
  levels it offered `هواء` for `خواء` in news text.
- **Only words of 2 to 16 Arabic letters** are checked, and only against
  dictionary words. A word typed with diacritics or tatweel is not checked.

## Rebuilding it

Run from the repository's root in Git Bash, with `python` meaning Python 3.11
in a virtual environment that has `requirements.txt` (install PyTorch from its
CUDA index first, as that file says). The fast check and the dictionary also
need `npm ci`, `npm run build` and `npm run fetch-models`.

**Train the first model first.** Step 4 starts from its weights, which are not
published. Check out `6887d51` and follow this file there, up to its step 4: the
code since then also makes `ض`/`ظ` slips, which the first model never saw. Its
run ends up in `training/slips/.cache/run1`.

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

# 4. Training, in one uninterrupted run, on from the first model's weights
python training/slips/train.py --steps 120000 --seed 2 --workers 2 --data training/slips/.cache/data-full \
  --start training/slips/.cache/run1/model.pt --added-layers 2 --out training/slips/.cache/run2

# 5. The compressed file (--method full writes the uncompressed one)
python training/slips/export.py training/slips/.cache/run2/model.pt --method A \
  --out training/slips/.cache/final/slips-int8.onnx
python training/slips/golden.py training/slips/.cache/final/slips-int8.onnx

# 6. The simulation: the fast check's changes, then the model and the rules
node training/slips/fast-check.ts training/slips/.cache/calibration training/slips/.cache/fast-calibration.json
python training/slips/simulate.py training/slips/.cache/final/slips-int8.onnx \
  training/slips/.cache/fast-calibration.json training/slips/.cache/labels.json \
  --add 4 --person 4.5 --block 2      # --sweep tries the levels

# 7. Tests
python -m unittest discover -s training/slips/tests -t training/slips
```

The simulation has one level for adding, real word or not, so its figures differ
a little from the checker's.

What a rebuild does not give back:

- **The first model's exact weights,** which step 4 starts from.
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
