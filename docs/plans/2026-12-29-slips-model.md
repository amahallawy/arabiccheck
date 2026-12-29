# Typing-slips model, step 1: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Train the typing-slips model from clean, repeatable code, compress it to at most 15.5 MB, and find out whether it is good enough to ship.

**Architecture:** Python under `training/slips/` extracts text, makes slips, trains and exports an int8 ONNX file. A simulator applies the design's adding and blocking rules to saved fast-check results, so accuracy is known before the extension changes. A small browser page measures memory and time.

**Tech Stack:** Python 3.11, PyTorch 2.16.0 (CUDA 13.2 build), numpy 2.4.6, safetensors 0.8.0, onnx 1.24.0, onnxruntime 1.32.0, `unittest`; Node 24 (runs `.ts` directly), Playwright 1.65.0, onnxruntime-web from the lockfile.

**Spec:** `docs/design/arabic-slips.md` (step 1 of its "Order of work") · **Issue:** #79 · **Branch:** `feature/#79-slips-model`

The working trial in `eval/local/slips-trial/` (git-ignored) shows every part once. Port from it; do not copy its one-line style.

## Global Constraints

- Never train on the owner's texts, QALB, or the pages in `training/known-words/exclude-pages.txt`.
- Never commit Wikipedia, news or UN text, model weights, or anything under `eval/local/`.
- Model file at most 15.5 MB. It must load in onnxruntime-web's WebAssembly build (IR version 9, opset 17).
- Nothing under `apps/`, `packages/`, `models.lock.json` or `NOTICE` changes. The pin and the notice come with step 2.
- CI stays Node-only (AgDR-0016): the Python tests run locally, with the output in the PR.
- Must reach: `ar-owner-1000` ≥ 60%, `ar-owner-text` ≥ 80%, `ar-errors` ≥ 78%; precision ≥ 95% on each; ≤ 1 false alarm per 1,000 words of the calibration text; ≤ 1 each on `ar-clean` and `ar-confusables`.
- Levels are chosen on the calibration text and clean sets, never on the owner's texts.
- Stage named files only. Commits end `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

## Review Focus

1. **Diacritics or tatweel in a word** (`يُراجع`, `كتـــاب`): the model reads the word without them and never proposes a change to such a word. Task 2.
2. **A sentence of more than 60 words, or a text with no full stop:** split into parts of at most 60 words, with every word still checked. Task 4.
3. **Correct feminine forms** (`أنتي`, `ذهبتي`): never flagged. Tasks 6 and 7.
4. **Words of 1 letter or more than 16, digits, Latin, emoji, hidden characters such as U+200C:** context only, no crash, no proposal. Task 2.
5. **Changes not yet labelled by hand:** the simulator refuses to give a false-alarm figure instead of giving a flattering one. Task 5.

## Files

| File in `training/slips/` | Responsibility |
|---|---|
| `text.py` | Tokens, letters, word pieces, making slips |
| `extract.py` | Plain sentences from the Wikipedia dump |
| `encode.py` | Sentences to number arrays for training |
| `model.py` | The network, loading bert-mini's weights |
| `train.py` | Training, held-out scores, checkpoints |
| `rules.py` | Dictionary search, lead, adding and blocking decisions |
| `export.py` | ONNX export and compression |
| `fast-check.ts` | Saves today's fast-check results for each test text |
| `simulate.py` | Scores the rules on those results |
| `bench/` | Browser page and script for memory and time |
| `tests/` | `unittest` tests, one file per module |
| `README.md`, `requirements.txt` | Data card and how to rebuild |

Working data goes to `training/slips/.cache/` (already ignored). bert-mini's files come from `training/deep-check/fetch.py`'s `.cache/bert-mini-arabic/`.

---

### Task 1: Decision record

**Files:** Create `docs/agdr/AgDR-0031-slips-model.md`

- [ ] **Step 1:** Write the AgDR in the format of `AgDR-0017`, with these decisions and their alternatives:
  - PyTorch for training only, never shipped (against ONNX Runtime training, JAX).
  - The word-level model of the design (against one masked row per candidate, and a letter-by-letter model).
  - Compression order: Task 7's A, then B, then C.
  - Model file under CC BY-SA 4.0 (owner decision, 2026-12-29).
  - `ar-confusables` gets its own limit of 1 under SC-001, and `ar-errors` a lower bound of 78% (owner decisions). The spec text itself changes in step 2, when it takes effect.
- [ ] **Step 2:** Commit `docs: AgDR-0031, training and compressing the slips model`.

### Task 2: Text and slips

**Files:** Create `text.py`, `requirements.txt`, `tests/test_text.py`

**Interfaces — produces:**
- `MAX_LETTERS = 16`, `MAX_PIECES = 5`, `LETTERS: list[str]` (U+0621–U+063A, U+0641–U+064A), `LETTER_ID: dict[str, int]` (from 1)
- `tokens(text: str) -> list[Token]`; `Token` is a frozen dataclass with `start: int`, `end: int`, `typed: str`, `word: str` (no marks). Offsets are positions in the text as given
- `is_checkable(token: Token) -> bool`
- `letter_ids(word: str) -> list[int]`; non-Arabic tokens give one id: digit 37, Latin 38, other 39
- `Pieces(vocab: Path)` with `.ids(word: str) -> tuple[int, ...]`
- `slip(word: str, rng: random.Random) -> str`

- [ ] **Step 1: Write the failing tests**

```python
def test_marks_are_ignored_but_offsets_kept(self):
    t = tokens("قد يُراجع")[1]
    self.assertEqual((t.typed, t.word, t.start, t.end), ("يُراجع", "يراجع", 3, 9))
    self.assertFalse(is_checkable(t))            # typed with a diacritic: never proposed

def test_only_plain_words_of_2_to_16_letters_are_checkable(self):
    text = "و كتاب 25 PDF 🙂 " + "ب" * 17
    self.assertEqual([t.word for t in tokens(text) if is_checkable(t)], ["كتاب"])

def test_hidden_characters_do_not_break_tokens(self):
    self.assertEqual([t.word for t in tokens("كتاب\u200c جديد") if is_checkable(t)], ["كتاب", "جديد"])

def test_pieces_ignore_hamza_and_stay_short(self):
    self.assertEqual(self.pieces.ids("أحمد"), self.pieces.ids("احمد"))
    self.assertLessEqual(len(self.pieces.ids("والمستشفيات")), 5)

def test_slips_follow_the_design(self):
    rng = random.Random(1); word = "يستخدمون"
    made = [slip(word, rng) for _ in range(20000)]
    self.assertTrue(all(len(s) == len(word) for s in made))
    changed = Counter(sum(a != b for a, b in zip(word, s)) for s in made)
    self.assertAlmostEqual(changed[1] / 20000, 0.62, delta=0.05)
    self.assertLessEqual(max(changed), 3)
```

- [ ] **Step 2:** Run `python -m unittest discover -s training/slips/tests -t training/slips`. Expected: import errors.
- [ ] **Step 3:** Implement `text.py`. Letter groups: `بتثنيى جحخ دذ رز سش صض طظ عغ فق هة`. Slip counts 1/2/3 with weights 62/33/5; each letter 90% same shape, else a neighbouring key on the Arabic keyboard rows in the trial's `common.py`. No letter is changed twice.
- [ ] **Step 4:** Run the tests. Expected: `OK`.
- [ ] **Step 5:** Commit `feat: text and typing slips for the slips model`.

### Task 3: Training text

**Files:** Create `extract.py`, `encode.py`, `tests/test_extract.py`

**Interfaces — produces:**
- `clean(wikitext: str) -> list[str]`; `pages(stream, exclude: set[str]) -> Iterator[str]`; `load_exclude(path: Path) -> set[str]`
- `python extract.py <exclude-pages.txt> <out.txt.gz> --keep 0.5 --seed 1` reads the unpacked dump on stdin and keeps half the sentences
- `python encode.py <out.txt.gz>` writes `corpus.npy`, `offsets.npy`, `letters.npy`, `pieces.npy`, `checkable.npy`, `words.txt` to `.cache/data/`; sentences of 4 to 64 tokens

- [ ] **Step 1: Write the failing tests**

```python
def test_excluded_redirect_and_talk_pages_are_left_out(self):
    dump = page("1", "0", KEEP) + page("2", "0", EXCLUDED) + page("3", "0", KEEP, redirect=True) + page("4", "1", KEEP)
    self.assertEqual(len(list(pages(io.StringIO(dump), {"2"}))), 1)

def test_markup_is_removed(self):
    self.assertEqual(clean("'''القاهرة''' هي [[مصر|عاصمة مصر]] وأكبر مدنها{{مرجع}} من حيث عدد السكان."),
                     ["القاهرة هي عاصمة مصر وأكبر مدنها من حيث عدد السكان."])

def test_an_empty_exclude_list_is_refused(self):
    with self.assertRaises(SystemExit): load_exclude(empty_file)
```

- [ ] **Step 2:** Run the tests. Expected: failures.
- [ ] **Step 3:** Port the trial's `extract.py` and `encode.py`.
- [ ] **Step 4:** Run the tests. Expected: `OK`.
- [ ] **Step 5:** Run `extract.py` on Instabox, where the verified dump already is (`~/slips-trial/wiki.bz2`; check its SHA-1 again). Copy only the result here, then run `encode.py`. Expected: between 105 and 125 million tokens. Record the counts for the data card.
- [ ] **Step 6:** Commit `feat: extract and encode the training text`.

### Task 4: Rules

**Files:** Create `rules.py`, `tests/test_rules.py`

**Interfaces — consumes:** Task 2's `Token`, `LETTER_ID`. **Produces:**
- `parts(tokens: list[Token]) -> list[list[Token]]`: ends at `. ! ? ؟ ؛` after at least 12 tokens, and at 60 tokens always
- `best_word(word: str, logprobs: np.ndarray, dictionary: set[str]) -> tuple[str | None, float]`: likeliest other dictionary word of the same length, and its lead
- `lead(typed: str, other: str, logprobs: np.ndarray) -> float`
- `Levels(add: float, person: float, block: float)`, frozen dataclass
- `adds(typed, other, lead, dictionary, levels) -> bool`; `blocks(typed, replacement, logprobs, levels) -> bool`

- [ ] **Step 1: Write the failing tests**, with `levels = Levels(add=4, person=6, block=6)`

```python
def test_long_text_is_split_without_losing_words(self):
    ts = tokens("كلمة " * 150); ps = parts(ts)
    self.assertTrue(all(len(p) <= 60 for p in ps)); self.assertEqual(sum(ps, []), ts)

def test_best_word_is_the_likeliest_dictionary_word(self):
    self.assertEqual(best_word("يزاجع", probs(likely="يراجع"), {"يراجع", "تراجع"})[0], "يراجع")
    self.assertEqual(best_word("يزاجع", probs(likely="يراجع"), set()), (None, -math.inf))

def test_adding(self):
    D = {"تراجع", "يراجع", "كتابه", "كتابة", "مدرسة"}
    self.assertTrue(adds("يزاجع", "يراجع", 4.0, D, levels))
    self.assertFalse(adds("يزاجع", "يراجع", 3.9, D, levels))
    self.assertFalse(adds("تراجع", "يراجع", 5.9, D, levels))   # person change: higher level
    self.assertTrue(adds("تراجع", "يراجع", 6.0, D, levels))
    self.assertFalse(adds("كتابه", "كتابة", 20.0, D, levels))  # both are words
    self.assertTrue(adds("مدرسه", "مدرسة", 4.0, D, levels))    # the typed one isn't

def test_blocking(self):
    self.assertTrue(blocks("الفوائض", "الفوائد", probs(likely="الفوائض", by=22), levels))
    self.assertFalse(blocks("اتخاد", "اتخاذ", probs(likely="اتخاذ", by=3), levels))
    self.assertFalse(blocks("دوله", "دولة", probs(likely="دوله", by=22), levels))    # ة/ه only
    self.assertFalse(blocks("الى", "إلى", probs(likely="الى", by=22), levels))       # hamza only
    self.assertFalse(blocks("إل", "إلى", probs(likely="إل", by=22), levels))         # length differs
```

  `probs` is a test helper giving a `[16, 37]` array where, at every position, the named word's letter leads every other letter by `by` (default 10).

- [ ] **Step 2:** Run the tests. Expected: failures.
- [ ] **Step 3:** Implement. The search is a beam of 60 over the 6 likeliest letters per position. The person rule is `prefixSwap` from `packages/checker-ar/src/deep.ts`, with the same letters and clitics.
- [ ] **Step 4:** Run the tests. Expected: `OK`. Commit `feat: adding and blocking rules`.

### Task 5: Simulator

**Files:** Create `fast-check.ts`, `simulate.py`, `tests/test_simulate.py`

**Interfaces — produces:**
- `node training/slips/fast-check.ts <calibration-dir> <out.json>`: runs the built checker without its deep check, in paragraphs, on the five Arabic sets and `news.json`/`un.json`. Rows: `{set, text, expected, changes: [[start, end, replacement]]}`
- `python simulate.py <model.onnx> <fast.json> <labels.json> --add N --person N --block N`: prints, per set, fixed %, precision, false alarms per 1,000 words, and every change to news, UN and clean text. `--sweep` tries `add` 3–8, `person` from `add` to 10, and `block` 4–10. Model inputs are fed by position (letters, then pieces)
- `labels.json`: key `typed|replacement|10 characters either side`, value `false-alarm`, `fix` or `wrong-fix`

- [ ] **Step 1: Write the failing tests**

```python
def test_an_unlabelled_change_gives_no_figure(self):
    r = score(rows_with_one_news_change, labels={})
    self.assertIsNone(r["news"].false_alarms); self.assertEqual(len(r["news"].unlabelled), 1)

def test_counts(self):   # 3 errors: one fixed by the fast check, one added, one missed; one false change blocked
    r = score(SMALL, labels={})["ar-errors"]
    self.assertEqual((r.fixed, r.errors, r.wrong, r.false_alarms), (2, 3, 0, 0))

def test_a_blocked_word_gets_no_other_suggestion(self):
    self.assertEqual(final_changes(BLOCKED_ROW, levels), [])
```

- [ ] **Step 2:** Run them. Expected: failures.
- [ ] **Step 3:** Implement both files.
- [ ] **Step 4:** Run them. Expected: `OK`.
- [ ] **Step 5: Check against the trial.** Run `simulate.py` on `eval/local/slips-trial/fp32.onnx` at add 4, person 4, block 6. Expected: `ar-owner-1000` 68% ± 1, `ar-owner-text` 87% ± 1, `ar-errors` 79% ± 1. A larger gap means a porting mistake.
- [ ] **Step 6:** Commit `feat: simulate adding and blocking on saved fast-check results`.

### Task 6: Model and training

**Files:** Create `model.py`, `train.py`, `tests/test_model.py`, `tests/feminine.json`

**Interfaces — produces:**
- `Slips().load_bert(path: Path) -> Slips`; `forward(letters: LongTensor[B, W, 16], pieces: LongTensor[B, W, 5]) -> FloatTensor[B, W, 16, 37]` (log-probabilities)
- `python train.py --steps 63000 --seed 1 --workers 2 --out .cache/run1`: a checkpoint and a held-out score every 6,000 steps; `--resume` continues from the last checkpoint

- [ ] **Step 1: Write the failing tests**

```python
def test_padding_does_not_change_a_sentence(self):
    alone = m(L[:1, :7], P[:1, :7]); padded = m(L, P)[:1, :7]
    torch.testing.assert_close(alone, padded, atol=1e-4, rtol=0)

def test_it_can_learn_a_tiny_set(self):      # 32 sentences, 300 steps, on the CPU
    self.assertGreater(share_of_slips_fixed(train_tiny()), 0.9)

def test_the_same_seed_gives_the_same_batches(self):
    self.assertTrue(all(torch.equal(a, b) for a, b in zip(first_batch(seed=1), first_batch(seed=1))))
```

- [ ] **Step 2:** Run them. Expected: failures.
- [ ] **Step 3:** Port the trial's network and training. Keep its settings: 6,000 words per batch, AdamW, learning rates 3e-4 (bert) and 1e-3 (new parts), 1,000 warm-up steps then cosine, weight 3 on slipped words, 0.1 on the word-prediction side task. A quarter of sentences have no slips. The schedule runs on steps, not minutes.
- [ ] **Step 4:** Run the tests. Expected: `OK`. Commit `feat: the slips model and its training`.
- [ ] **Step 5:** Train in the background (about 2.5 hours; tell the owner the graphics card is busy and the PC must stay awake). Expected at the end: at least 80% of slips fixed at 0.5 false alarms per 1,000 words on held-out Wikipedia sentences (81% in the trial).
- [ ] **Step 6:** Put the seven sentences from `eval/local/slips-trial/fem.py` in `tests/feminine.json` (they are made up, not the owner's text) and run the model on them. Expected: no feminine form has a lead above 0.

### Task 7: Compression and the checkpoint

**Files:** Create `export.py`, `tests/test_export.py`

**Interfaces — produces:** `python export.py <checkpoint> --method full|A|B|C --out <file>`. Graph inputs `letters` int64 [rows, words, 16] and `pieces` int64 [rows, words, 5]; output `logprobs` float32 [rows, words, 16, 37]

- [ ] **Step 1: Write the failing tests**

```python
def test_full_size_export_matches_pytorch(self):
    np.testing.assert_allclose(run_onnx(FULL, L, P), m(L, P).numpy(), atol=1e-3)

def test_the_file_fits_and_loads_on_the_web(self):
    self.assertLessEqual(FILE.stat().st_size, 15_500_000); self.assertEqual(onnx.load(FILE).ir_version, 9)
```

- [ ] **Step 2:** Implement method **A**: word embeddings int8 with one scale per row (as `training/deep-check/build.py` does), the four layers' matrices int8 per channel, everything else full precision. The word-prediction part is not exported. Expected size: about 14.5 MB.
- [ ] **Step 3:** Run `simulate.py --sweep`. Read by hand every change to news, UN and clean text at the candidate levels, and label it. Choose the lowest levels that meet the false-alarm limits, then move each 0.5 to the cautious side (adding and person up, blocking down). Then check the other goals.
- [ ] **Step 4:** Only if A misses a goal, **B**: also keep the matrices that hurt most in 16-bit, found by restoring one layer at a time, within 15.5 MB. Repeat Step 3.
- [ ] **Step 5:** Only if B misses, **C**: train 6,000 more steps with int8 rounding simulated, then export as A. Repeat Step 3.
- [ ] **Step 6:** Run the feminine-form check on the compressed file. Expected: nothing flagged at the chosen levels.
- [ ] **Step 7:** If all three miss, **stop and ask the owner**, with a table of what each reached.
- [ ] **Step 8:** Commit `feat: export and compress the slips model`.

### Task 8: Browser memory and time

**Files:** Create `bench/index.html`, `bench/worker.ts`, `bench/run.ts`

- [ ] **Step 1:** `node training/slips/bench/run.ts --deep old|new` opens a page in Playwright's Chromium whose worker loads today's English and Arabic models plus one deep model, with 4 threads as in `speed.spec.ts`. It prints the median deep time of 5 runs on that test's two 100-word texts, and the page process's private memory after 10 checks. The process comes from DevTools' `SystemInfo.getProcessInfo`; its memory from the operating system.
- [ ] **Step 2:** Run each side three times, alternating. Expected: `new` is no higher than `old` in memory, and in time on both texts. If it is higher, treat it as a missed goal (Task 7, Step 7).
- [ ] **Step 3:** Commit `test: browser memory and time of the slips model`.

### Task 9: Data card, results, pull request and release

**Files:** Create `README.md`, `tests/golden.json`; modify `docs/agdr/AgDR-0031-slips-model.md`, `CHANGELOG.md`

- [ ] **Step 1:** Write the data card like `training/deep-check/README.md`: source dump and SHA-1, excluded pages, word counts, slip rules, settings, library versions, licence (CC BY-SA 4.0; bert-mini MIT, Copyright (c) 2020 Ali Safaya), known limits (same length only, hamza not trained), size and SHA-256, chosen levels, and rebuild commands.
- [ ] **Step 2:** Write `golden.json`: 20 made-up sentences with each word's best word and lead from the final file. Step 2 of the design tests the browser against it.
- [ ] **Step 3:** Add the results tables to the AgDR, and an entry under `## [Unreleased]` in `CHANGELOG.md` saying a new Arabic model was trained and nothing changes for users yet.
- [ ] **Step 4:** Run the Python tests and `npm run typecheck && npm run test:coverage && npm run build && npm run test:e2e`. Expected: all pass.
- [ ] **Step 5:** Push and open the PR `feat(#79): train and compress the typing-slips model`, with a Glossary, the results, and the Python test output.
- [ ] **Step 6:** **Ask the owner** before publishing the model as the release `model-arabiccheck-slips-1`, marked "not latest" and with the CC BY-SA 4.0 notice. It is public and hard to take back.
- [ ] **Step 7:** The PR waits for the owner's approval, and merges only after 0.2.0 is released.
