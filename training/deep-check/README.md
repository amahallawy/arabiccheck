# The deep check's model: bert-mini-arabic as int8 ONNX

The deep check (AgDR-0016) scores candidate words in their sentence with a small
Arabic masked language model. Nobody publishes that model in a form the browser
runs, so these scripts convert it. The result is attached to a GitHub release of
this repository, and `models.lock.json` pins its URL and SHA-256.

## Data card

| | |
|---|---|
| Model | `asafaya/bert-mini-arabic`, BERT Mini: 4 layers, hidden size 256, 4 heads, 32,000 WordPiece pieces, about 11M parameters |
| Revision | `aa66a0dafdb30f08882b4f0603a81c74af3d7ba1` |
| Licence | MIT, Copyright (c) 2020 Ali Safaya ([alisafaya/Arabic-BERT](https://github.com/alisafaya/Arabic-BERT)); the Hugging Face card has no licence field |
| Training data | Per the model card: Arabic OSCAR (filtered Common Crawl), an Arabic Wikipedia dump, and other Arabic resources it doesn't name, about 8.2 billion words (~95 GB). MSA with some dialect. ArabicCheck trains nothing here: the weights are the author's |
| What ArabicCheck changed | The format only: an ONNX graph built from the same weights, with the word embeddings stored as int8 (one scale per row) and the encoder's matrix weights quantized to int8 |
| Output | `mlm-int8.onnx`, 12,318,796 bytes, SHA-256 `4d934ae8527b3e6da0ab490175db07d469bcf8dadb50cdf387ea3419d908ec58`. The build is deterministic: the same inputs and package versions give the same bytes |
| Known limits | The uncased tokenizer strips hamza (أ إ آ ؤ ئ become ا و ي), so the model can't judge hamza mistakes; the deep check leaves those to the fast check |

## Rebuilding it

Python 3.11, in this folder:

```
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements.txt   (.venv/bin/python on Linux and macOS)
.venv/Scripts/python fetch.py
.venv/Scripts/python build.py
```

- `fetch.py` downloads `config.json`, `model.safetensors` and `vocab.txt` at the
  pinned revision into `.cache/` (gitignored). It checks each file against the
  hash the Hub records and fails on a mismatch.
- `build.py` writes `.cache/out/mlm-int8.onnx` and prints its size and SHA-256.

The graph takes `input_ids` [rows, length] (int64), `attention_mask` [rows,
length] (float32) and `sel` [n] (int64, flat positions into rows × length). It
returns `logprobs` [n, 32000]: the log-probability of every piece at each
selected position.

## Publishing a new build

Publishing changes what every user downloads, so it needs the owner's OK.

1. Rebuild, and check that the deep check's eval results are unchanged or
   better (`npm run eval`).
2. Attach the file to a new release of this repository. The tag names the model
   and a build number, such as `model-bert-mini-arabic-int8-1`. Mark the release
   as not the latest, so it doesn't stand for a version of ArabicCheck.
3. Point `models.lock.json` at the asset, run `npm run fetch-models -- --relock`,
   and review the hash diff in the PR.
