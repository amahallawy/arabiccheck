# The deep check's known-words list

The deep check (AgDR-0016) leaves alone the words that Arabic Wikipedia uses
on at least 10 articles (AgDR-0017). Names, foreign words and correct words
outside tinyfix-ar's vocabulary are on the list; typos mostly aren't.
`build.ts` builds the list from a Wikipedia dump. The result is attached to a
GitHub release of this repository, and `models.lock.json` pins its URL and
SHA-256 as the set `ar-known`.

## Data card

| | |
|---|---|
| Source | Arabic Wikipedia, `arwiki-20261201-pages-articles.xml.bz2` from https://dumps.wikimedia.org/arwiki/20261201/ (2,049,900,829 bytes, SHA-1 `58d5d34c2a0de14bc913d610fb721a28eb343861`) |
| Licence | CC BY-SA 4.0, like the text it is counted from. The list is a separate file, not part of the MIT code; NOTICE has its entry |
| What is counted | Article pages only: namespace 0, no redirects. Every run of Arabic letters (hamza to yaa) in the page's wikitext, with diacritics, dagger alef and tatweel removed, up to 25 letters. For each word, the number of pages it is on |
| Left out | The 3,196 page IDs in `exclude-pages.txt`: the pages of the 150,000-word sample #35 used to measure the list, so that sample stays a fair test. 3,195 of them were article pages in this dump |
| Pages counted | 1,337,940; 552,293,460 words; 2,696,175 distinct words |
| Kept | Words on at least 10 pages that the deep check could ask about: outside tinyfix-ar's vocabulary, with a candidate from `unknownCandidates`. Also kept are words that become such a word with `و` or `ف` in front, because the deep check also looks up a word's rest after a leading `و` or `ف` |
| Output | `known-words.txt`: 54,702 words, sorted by UTF-16 code unit, one per line, UTF-8, 598,606 bytes, SHA-256 `eb363864aba5316bb1bc24f0ea933dd373705a42d81b31e1fb4ce2119f200b04` |
| Known limits | A typo that Wikipedia itself has on 10 or more pages is on the list, so the deep check's `dots` and `clitic` rules leave it alone. Short strings are the usual case (`قت`, `قن`, `النب`). The list matches tinyfix-ar 1.0.0's vocabulary and the deep check's candidate rule; if either changes, rebuild it |

## Rebuilding it

You need about 3 GB of disk, `bzcat` on PATH (Git for Windows has it), and the
models (`npm run fetch-models`). The count takes about 11 minutes.

```
npm run build
curl -LO https://dumps.wikimedia.org/arwiki/20261201/arwiki-20261201-pages-articles.xml.bz2
node training/known-words/build.ts count arwiki-20261201-pages-articles.xml.bz2 training/known-words/exclude-pages.txt counts.tsv
node training/known-words/build.ts list counts.tsv apps/playground/public/models/ar/ known-words.txt 10
```

The same dump, page list and code give the same bytes. Check the SHA-256
against the one above. A newer dump gives a slightly different list: if you
use one, record it here, publish the list as a new release asset, and update
`models.lock.json`.
