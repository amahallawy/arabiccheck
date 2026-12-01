# AgDR-0011: Arabic checks one sentence at a time, in merged batches, on several threads when the page allows

**Status**: Proposed · **Date**: 2026-12-01 · **Decided by**: Claude, approach approved by the owner (2026-12-01) · **Issue**: #21

## Context

SC-003 asks for a check of one paragraph (about 100 words) in under 100 ms.
In the production build on 2026-12-01, a 105-word paragraph of the owner's
text took 367–443 ms, and 102 words of `ar-clean` took 244–268 ms. Nearly all
of that time was tinyfix-ar's model. Profiling showed:

- **One pass costs about 4 ms plus about 1 ms per word the model judges** (browser, one thread).
  - The model is a GRU over a 16-word left window and a 4-word right window, hidden size 512, with int8 weights.
  - The gate matmuls take about 80% of it.
  - 100 judged words cost about 100 ms, so one thread can't meet SC-003 even with a single pass.
- **A check makes k+2 passes over the whole text** for a text with k changes.
  - `fix()` judges every word again after each change, so that later words read the fixed ones.
  - The checker then calls `judge()` once more for the labels.
  - The owner's paragraph needed 9 passes.
- **A paragraph is not checked the way the eval checks.** `npm run eval` checks one sentence per case. A paragraph differs in two ways:
  - It is one batch. The model quantizes its activations per batch, so the same word can score differently: by 0.15 on average and at most 0.5, when only the batch differs.
  - Each sentence reads the end of the sentence before it through the 16-word window.

  Together these move a word's margin by 0.5–0.8 on average and by up to 3.4, against thresholds of 2–9. Checked as ~100-word paragraphs, the Arabic sets showed a false alarm on `ar-clean` (حظر → حذر) and one on `ar-errors` that the per-sentence eval never shows.
- **onnxruntime-web can use several threads**, but only on a cross-origin-isolated page, which needs the COOP and COEP headers.
  - With 4 threads, 100 words took 48 ms instead of 108.
  - The scores were bit-identical with 1, 2 and 4 threads: int8 products are summed as integers, and each output is computed by one thread.
  - tinyfix and tinyfix-ar each set the thread count to 1 just before creating their session. They share one onnxruntime in the worker, which reads the count once, at its first session.

Questions:

1. How to make fewer, cheaper passes without changing what the model decides?
2. Whether to use threads, and how.

## Options

**Passes**

| Option | For | Against |
|---|---|---|
| Keep whole-text checks; only speed up the runtime | No change in results | Still k+2 passes; can't reach 100 ms; keeps the paragraph-only false alarms |
| Re-judge only the words after a change | Fewer rows | Results drift from tinyfix-ar's own `fix()` (different batches); needs tinyfix-ar's engine, which isn't public, so its code would be copied in |
| Check each sentence on its own, one after another | Exactly what the eval measures | 4 ms per call: 19 short sentences cost more than one pass |
| **Check each sentence with tinyfix-ar's own `fix()` and `judge()`, all at once, merging their concurrent model calls into one batch** | tinyfix-ar unchanged, through its public `ort` option; one batch per round (owner text: 3 runs instead of 19); a one-sentence text behaves exactly as before | Within a paragraph the batch differs from the eval's single sentence (0.15 average, 0.5 at most), so paragraphs need their own eval |

**Threads**

| Option | For | Against |
|---|---|---|
| One thread, as now | No headers | SC-003 can't be met |
| WebGPU | Fast hardware | No int8 kernels; would fall back to the CPU |
| Several workers, each with its own model | No headers | A model copy per worker (memory), and a scheduler to write |
| **Several onnxruntime threads (at most 4, half the cores) when the page is cross-origin isolated; one otherwise** | Bit-identical scores; 2.2× on 100 words; the page needs only two headers | The playground must send COOP/COEP, and so must any other host for it; the M1 extension needs its manifest's cross-origin keys |

## Decision

**Sentences** (`packages/checker-ar/src/sentences.ts`).
- The Arabic checker splits its text into sentences. A sentence ends after `.` `!` `?` `؟` or `…` (with any closing quotes or brackets) followed by space, or at a line break.
- Each sentence is checked with tinyfix-ar's `fix()`, and `judge()` runs only for a sentence that changed.
- The speller runs per sentence too: it reads one word at a time, so this changes nothing.
- No eval case contains a boundary, so `npm run eval` gives exactly the same results.

**Merged batches** (`packages/checker-ar/src/batch.ts`).
- The checker hands tinyfix-ar a wrapped onnxruntime, through tinyfix-ar's public `ort` option. All sentences of a check run at once.
- Whenever every unfinished sentence is waiting on the model, their calls go to the model as one batch, and each gets its own rows back. A text with one sentence has nothing to merge, and its call goes through unchanged.
- A call with the same inputs as an earlier call in the same check gets that call's outputs, without running the model again. This happens because `judge()` asks exactly what `fix()` asked first: both read the sentence as typed. The model is deterministic, so for a one-sentence text this returns exactly what a second run would. In a paragraph, the labels then come from the same scores `fix()` started from. This saves about a third of the work on text with mistakes.
- Checks still run one at a time, as before.

**Threads** (`packages/worker/src/threads.ts`).
- In the worker, onnxruntime uses `min(4, ceil(cores / 2))` threads when the page is cross-origin isolated, and 1 otherwise. That is onnxruntime's own default when isolated.
- The worker fixes the count before either checker loads, and keeps it, overriding the 1 that tinyfix and tinyfix-ar set: onnxruntime reads it once, at the first session.
- The playground sends `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp` from `vite dev` and `vite preview`. The service worker returns cached responses with the headers they were fetched with.
- The page loads nothing from another origin, so `require-corp` blocks nothing.

**Measured.**
- `npm run eval` also checks the Arabic sets as ~100-word paragraphs (config `paragraphs`): consecutive cases joined by a space, scored per case.
- A browser test reports the check time of the two paragraphs from #21.

## Consequences

- SC-003 is met in the production build on a cross-origin-isolated page. Measured on 2026-12-01 (owner's 16-core laptop, so 4 threads):
  - owner text, 105 words: 367–443 ms before, 60–68 ms after;
  - correct text, 102 words: 244–268 ms before, 45–54 ms after.

  The PR has the details. A laptop with 4 cores gets 2 threads; at the 2-thread speed measured above, that is roughly 85 ms for the owner text.
- The suggestions are the same on 1 and 4 threads. The eval texts checked as paragraphs in the browser gave identical lists, English and Arabic.
- Without the headers, the page still works on one thread: 96–128 ms for the owner text and 86–101 ms for the correct text. Any host of the playground has to send the headers. The M1 extension needs `cross_origin_embedder_policy` and `cross_origin_opener_policy` in its manifest, or it runs on one thread.
- Sentence-final words no longer read the next sentence, and sentence-initial words no longer read the previous one. That is how the eval has always measured the model. In paragraph mode it removed both false alarms that whole-text checks made.
- A paragraph's sentences share a batch, so a word near a threshold can still score a little differently than in the per-sentence eval. The eval's paragraph mode measures exactly this, and precision is judged on it too.
- The thread pin overrides a setting inside two third-party packages. If a later tinyfix or tinyfix-ar sets the count differently, this keeps working; a test covers the pin.
- `checker-ar` and `worker` import `onnxruntime-web` directly, at the version the playground already pins (1.31.1). Nothing new is downloaded.
