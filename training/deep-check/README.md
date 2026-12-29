# bert-mini-arabic: starting weights and word pieces

`fetch.py` downloads `asafaya/bert-mini-arabic` at a pinned revision into
`.cache/` (gitignored) and checks each file against the hash the Hub records.
The typing-slips model (`training/slips/`) starts from these weights, and the
checker ships the model's `vocab.txt` unchanged, as the set `ar-pieces`.

| | |
|---|---|
| Model | `asafaya/bert-mini-arabic`, BERT Mini: 4 layers, hidden size 256, 4 heads, 32,000 WordPiece pieces, about 11M parameters |
| Revision | `aa66a0dafdb30f08882b4f0603a81c74af3d7ba1` |
| Licence | MIT, Copyright (c) 2020 Ali Safaya ([alisafaya/Arabic-BERT](https://github.com/alisafaya/Arabic-BERT)); the Hugging Face card has no licence field |
| Training data | Per the model card: Arabic OSCAR (filtered Common Crawl), an Arabic Wikipedia dump, and other Arabic resources it doesn't name, about 8.2 billion words (~95 GB). MSA with some dialect |

Until 0.2.0 the checker used this model itself, converted to int8 (AgDR-0016).
AgDR-0032 replaced it; the conversion script is in Git at `41be0cb`.
