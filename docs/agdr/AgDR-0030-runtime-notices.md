# AgDR-0030: How the notices of the libraries inside ONNX Runtime ship

**Status**: Proposed · **Date**: 2026-12-28 · **Decided by**: Claude; the owner asked for the notices (2026-12-28) · **Issue**: #75

## Context

`ort-wasm-simd-threaded.wasm` has other projects' code compiled into it
(Abseil, Eigen, FlatBuffers, nlohmann/json, Protocol Buffers, RE2, SafeInt).
Their licences ask for their notices to travel with it, and Eigen's (MPL-2.0)
also asks us to say where its source is. Microsoft lists them in
`ThirdPartyNotices.txt`, but the `onnxruntime-web` npm package leaves that file
out, and `NOTICE` named only ONNX Runtime. The built playground had no licence
files at all.

## Options

| Choice | Options | Picked |
|---|---|---|
| Which notices | Our own shorter list of what is in the `.wasm`; **Microsoft's file, unchanged** | Microsoft's file |
| Where it comes from | Downloaded at build time with a recorded hash, like the models; **committed in `third-party/`, one file per version** | Committed |
| Keeping it in step | A note in the docs; **the version is in the file name and the build stops if the installed version's file is missing** | Build check |
| The playground's `NOTICE` and `LICENSE` | Copied to `public/`, which would need more ignore rules; **emitted by the build's own plugin** | Emitted |

## Decision

- `third-party/onnxruntime-<version>-ThirdPartyNotices.txt` is Microsoft's file
  at the tag `v<version>`, byte for byte (`.gitattributes` turns off line-ending
  conversion). `copyOrt` puts it next to the runtime as
  `ort/ThirdPartyNotices.txt`, so both apps get it the same way.
- A shorter list would mean working out, for each version, exactly what ends up
  in the `.wasm`. Leaving one out is the mistake this fixes; naming a few that
  aren't there does no harm, and `NOTICE` says so.
- Microsoft's file isn't complete, so `NOTICE` adds what we found missing: the
  Eigen revision and patches (from ONNX Runtime's `cmake/`); musl, the C library
  Emscripten links in; and code with its own notice inside listed libraries:
  `utf8_range` in Protocol Buffers, the UTF-8 decoder and Grisu2 in
  nlohmann/json, and `rune.cc` in RE2. The `.wasm` has no symbols, so this comes
  from its strings and the upstream sources, not from a full list of what was
  linked.
  Emscripten's LLVM libraries (libc++, compiler-rt) need no notice: their
  licence has an exception for compiled code.
- The playground's cache version includes the licence texts, so a changed
  `NOTICE` reaches people who already have the page.

## Consequences

- 338 KB more in each package and in the playground's cache.
- Updating `onnxruntime-web` means adding that version's file, removing the old
  one, updating its hash in `scripts/test/ort.test.ts`, and checking the versions
  and sections in `NOTICE`. The build and a test stop on a missing or changed
  file or an old ONNX Runtime version in `NOTICE`; nothing checks the Eigen
  revision or the added sections.
