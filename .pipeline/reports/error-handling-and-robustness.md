# AUDIT REPORT — `error-handling-and-robustness`

**Repo:** `C:\Projects\Chronicle` @ `fd1de43 "DocX Import"` · **Date:** 2026-12-15
**Plan:** `.pipeline/plans/error-handling-and-robustness.md` · **Mode:** verification-only (no application code touched)

---

## 1. Scope

Audited (files + anchors re-verified by grep/read at execution time; line numbers confirmed against the working tree, no drift found):

- `src/services/epub/docxImporter.ts` (1290 lines) — `isDocxFile` (L73–76), sub-parsers `parseCoreProperties`/`parseStylesMap`/`parseNumberingMap`/`parseDocumentRels` (L154–356), `normalizeZipPath` (L135–149), `parseRun` image handling, `collectBodyElements` (L660–673), `splitDocxBlocksIntoChapters` strategies A–D incl. strategy-D fallback (L955–964), `parseDocxToBook` (L973–1290).
- `src/context/EpubContext.tsx` — the only three `parseDocxToBook` callers (import at L61; calls at L1953, L2161, L3366 — grep-confirmed exhaustive): `loadAnyFile` (catch L2054–2056, finally L2057–2059), `openLocalDocument` (catch L2283–2291, finally L2292–2294), `loadFromCloud` (catch L3532–3540, finally L3541–3543); `closeOpenFile` (L1792+).
- Entry-point extension filters: `src/App.tsx` (drag filter L171–184, `accept` L207), `src/components/Welcome/WelcomeScreen.tsx` (L56, L73), `src/components/Header.tsx` (L344), `src/components/Library/LibraryView.tsx` (L169), `src/components/Cloud/CloudFileBrowserModal.tsx` (L266), `src/services/cloud/webdavClient.ts` (classification L336–358).
- Blob-URL lifecycle repo-wide (`createObjectURL`/`revokeObjectURL` grep), `src/services/native/tauriFs.ts` (`readLocalBinaryFile` L195–201; paired create/revoke L84/L91), `src/services/epub/epubExporter.ts` (`normalizeBookIdentifier` L41–56), `src/services/epub/htmlUtils.ts` (`injectAssetUrls` L164–235), JSZip 3.10.1 error literals in `node_modules/jszip/lib`.

Delegated elsewhere (cross-reference only, not re-audited): content-fidelity semantics (footnotes/textboxes/comments/tracked changes) → report `docx-content-fidelity`; import flow UX → `docx-import-flow`; chapter splitting → `chapter-splitting-strategies`; metadata/book structure → `metadata-and-book-structure`.

## 2. Method

- **Static trace (primary):** grep/read re-confirmation of every anchor cited below; full read of `docxImporter.ts` and the three caller regions.
- **Dynamic harness (executed successfully, jsdom available):**
  - Bundle: `node_modules\.bin\rolldown src\services\epub\docxImporter.ts -o <scratch>\robustness\docxImporter.bundle.mjs -f esm -p node` → rolldown v1.2.9, output 345.37 kB (jszip inlined). Scratch: `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\robustness\` (repo untouched; `npm install jsdom --prefix <scratch>` succeeded — network available).
  - Runtime: Node v22.23.3. Polyfill: `globalThis.DOMParser = new JSDOM('').window.DOMParser` (real parser, no stub). Node 22 provides native `Blob` + `URL.createObjectURL` (`blob:nodedata:…`), monkey-patched with create/revoke counters per run.
  - Fixtures built with the repo's own jszip (`file:///C:/Projects/Chronicle/node_modules/jszip/lib/index.js`); runner feeds each through the real bundled `parseDocxToBook`, prints raw captured output (`results.jsonl`), re-runs each with an `ArrayBuffer` copy to confirm input-type equivalence (all fixtures: accepted identically).
  - jsdom parsererror calibration probe: empty string, whitespace, unterminated tags, truncated mid-tag, non-XML → all produce a `parsererror` root (matches Chrome expectation for these shapes); valid empty `<w:body/>` → no parsererror.
- **Literal-extraction rule:** every error message, template, and literal quoted in this report was extracted programmatically from source (grep/read output shown in the audit session) or copied from captured runtime output. None were retyped from the plan.
- Caller-level dynamics (React/Tauri/WebDAV) not executed; caller contract verified statically per plan §3.

**Headline answer to the audit question — "does EVERY failure mode end in a user-visible notification?"**
**No.** Every *thrown* error becomes a notification (all three call sites catch + `showNotification('error', …)` + `finally { setIsLoading(false) }`; no pre-parse state mutation anywhere). But several failure/degradation modes are **silent by design**: (a) malformed styles/numbering/rels/core XML → empty maps, success still reported; (b) image rels pointing at missing zip entries or external targets → images silently dropped; (c) footnotes/comments/textboxes are never read at all; (d) STORE-entry internal corruption is silently accepted as mojibake (fixture F15, new finding); (e) drag-and-drop of an unsupported extension does nothing with no notification; (f) whitespace-only documents bypass the placeholder fallback (F12 deviation). Details in §3 and §8.

## 3. Failure-mode table

Literals below are extracted verbatim. App throws (all three, `docxImporter.ts`): L981 `'Invalid DOCX file: word/document.xml was not found.'`, L1050 `'Invalid DOCX file: failed to parse word/document.xml.'`, L1055 `'Invalid DOCX file: document body is missing.'`. Caller templates (`EpubContext.tsx`): L2056/L2291 `` `Failed to open file: ${err?.message || 'Unknown error'}` ``, L3540 `` `Failed to open cloud manuscript: ${err?.message || 'Unknown error'}` ``. JSZip literals: `zipEntries.js:167–168` `"Can't find end of central directory : is this a zip file ? " + "If it is, see https://stuk.github.io/jszip/documentation/howto/read_zip.html"`, `zipEntries.js:170` `"Corrupted zip: can't find end of central directory"`, `load.js:22` `"Corrupted zip : CRC32 mismatch"` (only when the `checkCRC32` option is enabled — **default is `checkCRC32: false`**), `compressedObject.js:38` `"Bug : uncompressed data size mismatch"`, `reader/DataReader.js:26` `"End of data reached (data length = …). Corrupted zip ?"`.

| Failure mode | Code path (file:line) | Mechanism | User-visible outcome | Dynamic evidence |
|---|---|---|---|---|
| Not a zip (random bytes / OLE `.doc` renamed) | `docxImporter.ts:977` `JSZip.loadAsync` — no try/catch | propagates | error notification with **raw jszip text incl. stuk.github.io URL** | F2/F3 THREW, captured L167 literal; create/revoke 0 |
| Truncated zip | `docxImporter.ts:977` | propagates | same class | F4 THREW `"Corrupted zip: can't find end of central directory"` (zipEntries.js:170) |
| DEFLATE-internal corruption | jszip inflate → `compressedObject.js:38` | propagates via entry decompression | error notification with raw pako-era text `"Bug : uncompressed data size mismatch"` | deflate probe THREW (mid-stream and tail byte flips) |
| **STORE-internal corruption** | `JSZip.loadAsync(data)` — no options; jszip default `checkCRC32: false` | **undetected** | **success notification; book contains corrupted text** | F15 RESOLVED with mojibake (see §8.1) |
| Missing `word/document.xml` | `docxImporter.ts:979–982` | app throw L981 | app message in notification | F5 THREW L981 literal |
| Malformed `document.xml` (empty/unterminated/etc.) | `docxImporter.ts:1047–1051` (`querySelector('parsererror')` at L1049) | parsererror → app throw L1050 | app message in notification | F6/F7 THREW L1050 literal; jsdom parsererror present for all malformed shapes |
| Missing `w:body` | `docxImporter.ts:1053–1056` | app throw L1055 | app message in notification | static (no fixture reached this: parsererror fires first for empty bodies in jsdom; `<w:body/>` valid → strategy D instead) |
| Empty `<w:body/>` | strategy D, `docxImporter.ts:959–963` | fallback, no throw | **success**: 1 chapter `` `<h1>${escapeHtml(bookTitle)}</h1><p>Begin writing here...</p>` `` (L962) | F8 RESOLVED, placeholder present |
| Whitespace-only paragraphs | strategy-D gate L957 `fallbackBlocks.some(b => b.text || b.html)` — `'   '` is truthy | **bypasses placeholder** | success: 1 chapter of whitespace text, **no placeholder** | F12 RESOLVED, placeholder=false (deviation, §8.7) |
| Missing styles/numbering/rels/core.xml | sub-parsers early-return on `undefined` (L155/L196/L280/L330 pattern) | silent empty-map fallback | success, degraded formatting | F9 RESOLVED (assets = style.css only) |
| Malformed styles/numbering/rels/core XML | parsererror checks L160/L202/L286/L336 → `return {}`/empty map; `catch {` at L186/L222/L312/L351 | **silent degradation, no notification** | success notification claims normal import | static (sub-parsers verified to swallow) |
| Image rel → missing zip entry | `docxImporter.ts:1009–1010` `if (!mediaEntry) continue;` | silent skip; no `<img>` emitted | image silently absent | F10 RESOLVED, 0 `<img>`, text intact |
| Image rel → `TargetMode="External"` | image branch does not check mode (only hyperlink branch does); `normalizeZipPath('word/', 'https://example.com/i.png')` → `word/https:/example.com/i.png` (derived by executing L135–148 verbatim) → zip lookup misses → skipped via L1010 | silent skip | image silently absent | F11 RESOLVED, 0 `<img>` |
| Footnotes/comments/textboxes present | `footnotes.xml`/`comments.xml` never loaded (L984–990 loads 5 parts); `collectBodyElements` L660–673 unwraps only top-level `p`/`tbl`/`sdt` | silent drop | success notification claims full import; content missing | cross-ref `docx-content-fidelity` (fidelity scope note present → major, not critical) |
| `.doc`/wrong extension dropped via drag-drop | `App.tsx:172–183` `if` with no `else`; WelcomeScreen same shape | nothing happens | **no notification, no feedback** | static |
| Tauri read failure | `tauriFs.ts:195–201` → `EpubContext.tsx:2101` | propagates | `` `Failed to open file: ${err?.message || 'Unknown error'}` ``; non-Tauri path throws extracted literal `'Native file system operations are only supported in desktop app mode.'` (tauriFs.ts:197) | static |
| Cloud download failure | `EpubContext.tsx:3284` region | propagates | `` `Failed to open cloud manuscript: ${err?.message || 'Unknown error'}` `` | static |
| `getFileMetadata` failure (cloud) | inner try/catch L3253–3257 | console.warn, continue with null meta | none (acceptable) | static |
| Post-parse side-effects fail inside try | `recordToLibrary`/`saveDesktopSession` after parse (e.g. L2048–2051) | caught by the same open-failure catch | misleading `Failed to open file: …` although the book imported (state already mutated) | theoretical, see §8.8 |

## 4. Fixture results

All fixtures executed against the real bundle with jsdom; "captured output" copied from `results.jsonl`/probe logs. Input-type check: every fixture re-run with an `ArrayBuffer` copy behaved identically.

| ID | Construction | Static prediction (source) | Dynamic result (captured) | Verdict |
|----|--------------|---------------------------|---------------------------|-------|
| F1 | Valid tiny docx (content-types + 2 paragraphs + core.xml) | RESOLVE; title from core.xml | RESOLVED 23 ms; title `My Test Novel`, creator `Test Author`, 1 chapter, text intact, 0 blob URLs | **PASS** |
| F2 | 4 KB random bytes named `.docx` | THREW jszip central-dir literal | THREW `"Can't find end of central directory : is this a zip file ? If it is, see https://stuk.github.io/jszip/documentation/howto/read_zip.html"` | **PASS** |
| F3 | OLE header `D0 CF 11 E0 A1 B1 1A E1` + padding | THREW same as F2 | THREW identical literal | **PASS** |
| F4 | F1 zip truncated (−300 bytes) | THREW jszip corrupted literal | THREW `"Corrupted zip: can't find end of central directory"` (zipEntries.js:170 branch — signature present, EOCD missing) | **PASS** |
| F5 | Valid zip without `word/document.xml` | THREW app L981 literal | THREW `'Invalid DOCX file: word/document.xml was not found.'` | **PASS** |
| F6 | `document.xml` = `''` | parsererror → THREW L1050 | THREW `'Invalid DOCX file: failed to parse word/document.xml.'` (jsdom parsererror on empty doc; no browser divergence expected) | **PASS** |
| F7 | Unterminated `<w:p>` | THREW L1050 | THREW same L1050 literal | **PASS** |
| F8 | Valid XML, empty `<w:body/>` | RESOLVE; 1 chapter; strategy-D placeholder | RESOLVED; title `F8 Empty Body` (filename-derived); text `F8 Empty Body Begin writing here...`; placeholder present | **PASS** |
| F9 | `word/document.xml` only | RESOLVE; style.css asset only; filename title | RESOLVED; title `F9 Document Only`; assets = [`style`]; text `Only document part.` | **PASS** |
| F10 | Image rel → **missing** zip entry | RESOLVE; no `<img>`; text intact | RESOLVED; 0 `<img>`; text `Text around a missing image.`; silent drop confirmed | **PASS** |
| F11 | Image rel `TargetMode="External"` | RESOLVE; skipped via bogus normalized path | RESOLVED; 0 `<img>`; normalized shape `word/https:/example.com/i.png` (computed by executing L135–148 verbatim) can never match a zip entry | **PASS** |
| F12 | 3 whitespace-only paragraphs | Plan predicted strategy-D placeholder via L957 | RESOLVED; 1 chapter; **placeholder absent**; chapter content is whitespace text | **PASS with prediction correction** — L957 `b.text \|\| b.html` treats `'   '` as truthy content, so the placeholder branch (L959–963) is unreachable for whitespace paragraphs. Plan's prediction was wrong; code behavior is deterministic and harmless-ish (§8.7) |
| F13 | `isDocxFile` matrix | Extension-only semantics (L73–76) | `BOOK.DOCX`→true, `book.doc`→false, `noext`→false, `notes.docx.zip`→false, `book.docx`→true, `BOOK.DocX`→true, `new File([],'A.DOCX')`→true, **`.docx`→true** (dotfile), **`' book.docx '`→false** (no trim) | **PASS** (matches `name.toLowerCase().endsWith('.docx')`; quirks noted §8.6) |
| F14 | Stress: 95 `Heading 1`-styled paragraphs + real 1×1 PNG | RESOLVE; 95 chapters; unique ids; 1 blob URL; <10 s | RESOLVED **63 ms**; 95 chapters; all `chapter-N` ids unique; TOC ids unique; manifest 99 keys (95 chapters + style + nav + ncx + img-1); 1 `<img>` with blob URL; counters create=1/revoke=0 | **PASS** (no scale escalation) |
| F15 *(optional)* | STORE zip, one byte flipped inside data | Expected jszip CRC literal via L984–990 | **RESOLVED** with corrupted text (`CRC c∩┐╜rruption target text.` as captured — byte-level corruption of the source word, rendering varies by console encoding); no error anywhere | **MISMATCH → investigated** (§8.1): jszip's CRC check is opt-in (`checkCRC32: false` default in `load.js` options extension; check gated at `load.js` `if (options.checkCRC32)`), and `JSZip.loadAsync(data)` is called without options, so STORE corruption is undetected. DEFLATE corruption, by contrast, is caught (`"Bug : uncompressed data size mismatch"`, deflate probe) |
| F7b *(extra leak probe)* | Image rel with **existing** entry + unterminated document.xml | Image loop (L1004–1044) runs before document parse (L1047) → throw leaks blob URL(s) | THREW L1050 literal; counters **create=1, revoke=0, leaked-live=1** | **Confirms failure-path leak** (§5.3) |

No fixture was blocked; none produced a crash, hang, or unhandled rejection.

## 5. Resource lifecycle analysis

**5.1 Site counts (repo-wide grep, full output captured in audit session):**

- `createObjectURL` sites in the DOCX import path: **exactly 1** — `docxImporter.ts:1026` `const blobUrl = URL.createObjectURL(blob);` (inside the image loop L1004–1044).
- `revokeObjectURL` sites in the DOCX import feature: **0** — none in `docxImporter.ts`; `closeOpenFile` (`EpubContext.tsx:1792+`) does not revoke session asset blob URLs.
- Repo-wide: 17 `createObjectURL` sites, 15 `revokeObjectURL` sites. Revokes exist only in ephemeral flows: `tauriFs.ts:91`, `EpubContext.tsx:3953`, `CoverStudio.tsx:515/522`, `pdfBookTypesetter.ts:533/724`, `libraryStorage.ts:122/129/134`, `qwenTtsEngine.ts:605/611/627/687/693/698`. **Never-revoked long-lived asset sites (8):** `docxImporter.ts:1026`, `projectFormat.ts:343`, `epubParser.ts:177`, `AssetManager.tsx:26`, `WysiwygEditor.tsx:2223`, `EpubContext.tsx:2932/3056/3148/4185`. The DOCX feature follows the established house pattern — systemic, not a DOCX-specific regression (noted, not blamed as regression, per plan §4.5).

**5.2 Per-import retention:** N embedded images → N blob URLs + N `Blob`s + image bytes retained ≈3× each (`rawFiles` entry L1023, `assets[].data` L1035, `Blob` L1025). URLs are consumed by `injectAssetUrls` (`htmlUtils.ts:164–235`) for editor display, so success-path retention is by-design for the session's lifetime; re-importing k times accumulates k×N URLs until page unload. Counter evidence (success path): F14 create=1/revoke=0 with the URL legitimately in use.

**5.3 Failure-path leak (demonstrated):** image extraction (L1004–1044) executes **before** the `document.xml` parse (L1047) and the body check (L1053). A throw at L1050/L1055 therefore orphans every already-created blob URL with zero consumers and zero references held by the app (the `Book` is discarded by the caller's catch). Measured: **F7b create=1, revoke=0, leaked-live=1**. For an illustrated document failing at parse time, N URLs leak per attempt; repeated attempts grow linearly until reload. Bounded by usage but monotone.

**5.4 Cloud/Tauri paths:** clean — `blob.arrayBuffer()` (L3366) and `readLocalBinaryFile` create no URLs.

## 6. ID-collision analysis

Generated per import (all deterministic except the book identifier):

| Id | Template (extracted) | Site |
|---|---|---|
| Image asset | `` `img-${imgCounter}` `` | `docxImporter.ts:1019` |
| Chapter | `` `chapter-${chapterNum}` `` | `docxImporter.ts:1142` |
| TOC item | `` `toc-${chapterId}` `` → `toc-chapter-N` | `docxImporter.ts:1171` |
| NCX navpoint | `navpoint-${idx + 1}` | `docxImporter.ts:1217` |
| Fixed | `style` (L1108/1117), `nav` (L1123), `ncx` (L1130), `pub-id` (L1229/1231) | manifest/OPF |

- Within a book: chapter/TOC/navpoint ids derive from sequential counters — F14 confirms 95 unique chapter ids and unique TOC ids at scale. Duplicate image rels to the same zip path are deduped (`seenMediaPaths`, L1002/L1006–1007); two rel ids to the same media resolve to one asset (map keyed by zip path, L1022) — no clash.
- Across books: ids are book-scoped; the book identifier is a fresh random UUID per import — `normalizeBookIdentifier()` called with no argument at `docxImporter.ts:1099` → `urn:uuid:${crypto.randomUUID()}` (`epubExporter.ts:44–45`). F1/F8/F9/F10/F11/F12/F14/F15 each captured a distinct `urn:uuid:…`. No cross-book id registry exists; **no collision vector found** statically or dynamically.
- `w:bookmarkStart` is never processed (grep `bookmark` in `docxImporter.ts` → no hits) — no bookmark ids generated at all (fidelity cross-ref, `docx-content-fidelity`).

## 7. Scale assessment

No streaming anywhere: whole file → `ArrayBuffer` → in-memory JSZip → full DOM via `DOMParser` → per-chapter HTML strings; EPUB package assembled fully in memory. Same pattern as `epubParser`/`projectFormat`. Empirical data point: **F14 (95 heading chapters + image) resolved in 63 ms** with 99 manifest entries — four orders of magnitude below the plan's 10 s escalation threshold. Image bytes ≈3× retention per image (§5.2) is the only notable multiplier and is bounded by document size. **Rank: minor** (no pathological behavior observed; theoreticals only for image-heavy documents).

## 8. Ranked issues

**8.1 MAJOR — Internal STORE-entry corruption silently accepted (no integrity check).**
Evidence: fixture F15 resolved with corrupted text and zero errors; root cause `JSZip.loadAsync(data)` called without options at `docxImporter.ts:977`, while jszip defaults `checkCRC32: false` (`node_modules/jszip/lib/load.js` options extension) and gates the CRC check on that flag (`load.js` `if (options.checkCRC32)`; literal `"Corrupted zip : CRC32 mismatch"` at `load.js:22` exists but is unreachable). Impact: a bit-rotted STORED docx imports as a subtly wrong book under a success notification. Mitigating: Word writes DEFLATE, and DEFLATE corruption *is* caught (`"Bug : uncompressed data size mismatch"`, `compressedObject.js:38`, reproduced by probe) — exposure limited to non-Word-produced STORE zips. Repro: F15. Suggested direction (prose): pass `{ checkCRC32: true }` to `loadAsync`, or surface entry-level decompression warnings.

**8.2 MAJOR — Raw jszip/pako internal error text surfaced to users.**
Evidence: F2/F3/F4 captured messages include `"Can't find end of central directory : is this a zip file ? If it is, see https://stuk.github.io/jszip/documentation/howto/read_zip.html"` (a third-party docs URL) and `"Bug : uncompressed data size mismatch"`; `EpubContext.tsx:2056/2291/3540` templates pass `err?.message` through verbatim. Rubric's exemplar major ("raw jszip string with a docs URL"). Impact: non-technical users see library-internal strings on the most common failure (wrong file type). Repro: F2/F3/F4. Suggested direction: classify known rejection patterns (zip-signature checks) into friendly copy before notification.

**8.3 MAJOR — Blob URLs never revoked; failure path orphans them (measured).**
Evidence: 1 create site (`docxImporter.ts:1026`), 0 revokes in the feature; F7b measured create=1/revoke=0/leaked-live=1 after a post-extraction throw; `closeOpenFile` never revokes. Systemic house pattern (`projectFormat.ts:343`, `epubParser.ts:177`, `AssetManager.tsx:26`, `WysiwygEditor.tsx:2223`, `EpubContext.tsx:2932/3056/3148/4185` also never revoked) — noted as app-wide, not a DOCX regression. Impact: monotone growth until page unload; orphaned URLs after failed imports have no consumer at all. Repro: F7b, F14 counters. Suggested direction: revoke the batch on parse failure; revoke session asset URLs in `closeOpenFile`.

**8.4 MAJOR — Silent content drops masked by the success notification.**
Evidence: (a) footnotes/comments/textboxes never read (`footnotes.xml`/`comments.xml` absent from the 5 parts loaded at L984–990; `collectBodyElements` L660–673 unwraps only top-level `p`/`tbl`/`sdt`); (b) images silently dropped when the rel target is missing (`docxImporter.ts:1009–1010`, F10) or external (F11, bogus path `word/https:/example.com/i.png`); (c) malformed styles/numbering/rels/core degrade to empty maps with parsererror checks at L160/L202/L286/L336 and swallow catches at L186/L222/L312/L351 — all under a success notification. Classification note: fidelity audit (`docx-content-fidelity`) has a scope note, so per rubric this is **major, not critical**, cross-referenced to avoid double-counting. Impact: user believes the import is complete. Suggested direction: collect drop counts during parse and surface a warning notification ("2 images and footnotes could not be imported").

**8.5 MINOR — Drag-drop of unsupported extensions is silently ignored.**
Evidence: `App.tsx:172–183` and `WelcomeScreen.tsx` use an `if` with no `else`; dropping a `.doc` (or any non-listed extension) produces no notification. Impact: zero feedback on a plausible user action. Suggested direction: else-branch info notification.

**8.6 MINOR — Extension-only detection quirks.**
Evidence: `isDocxFile` = `name.toLowerCase().endsWith('.docx')` (`docxImporter.ts:73–76`); F13 matrix shows `.docx` (bare dotfile) → true and `' book.docx '` → false (no trim). Mitigation: every entry point pre-filters (App.tsx L172–180/L207, WelcomeScreen L56/L73, Header L344, LibraryView L169, CloudFileBrowserModal L266, webdavClient L336–345 lowercased). Impact: negligible via UI; theoretical only.

**8.7 MINOR — Whitespace-only documents bypass the strategy-D placeholder.**
Evidence: strategy-D gate `fallbackBlocks.some(b => b.text || b.html)` (`docxImporter.ts:957`) treats `'   '` as content, so F12 produced a whitespace-text chapter instead of the `<p>Begin writing here...</p>` placeholder that a truly empty body (F8) gets. Impact: inconsistent UX for near-empty documents; no data loss. Suggested direction: trim-test block text in the L957 gate.

**8.8 MINOR — Post-parse side-effect failures would be misreported as open failures.**
Evidence: `recordToLibrary`/`saveDesktopSession` run inside the same try after parse (e.g. `EpubContext.tsx:2048–2051`); if either throws, state is already mutated but the catch emits `Failed to open file: …`. Reachability not proven (side-effect functions not audited for throws) — recorded as theoretical per plan A2. Suggested direction: separate try/catch around persistence side-effects.

## 9. Verdict

**PASS-WITH-CONCERNS.** No critical findings: every thrown error propagates to one of the three call sites, each of which catches, notifies with an extracted template, and resets loading state in `finally`; no state mutation occurs before parse resolves; parsererror detection is present at all five DOM parse sites (L160/L202/L286/L336/L1049); 16 dynamic probes (F1–F15, F7b, deflate probes) produced no crash, hang, or unhandled rejection, and all 14 planned fixtures behaved safely. Four majors are present per the rubric: raw jszip error text with a docs URL (8.2, the rubric's own example), a demonstrated never-revoked blob-URL leak including the orphaned failure path (8.3, measured), silent content drops masked by success (8.4, cross-referenced to the fidelity audit), and — new from dynamic testing, deviating from the plan's static prediction — silent acceptance of STORE-entry corruption because jszip's CRC check is off by default (8.1). Failures are generally user-visible; the concerns are quality, integrity-check, and lifecycle issues rather than crash or data-loss paths.

## 10. Notes

- **jsdom availability:** installed successfully into scratch (`npm install jsdom --prefix`); no fixture was blocked. jsdom's `DOMParser` produced `parsererror` for empty, whitespace-only, unterminated, truncated, and non-XML inputs — consistent with the Chrome expectation used in planning; no browser-vs-jsdom divergence affected any verdict. Node 22 native `Blob`/`URL.createObjectURL` used for leak counters (`blob:nodedata:` scheme; counting behavior identical).
- **F12 prediction correction** documented in §4: the plan's static prediction (placeholder via the L957 filter) was wrong because whitespace text is truthy; code behavior recorded, severity minor (8.7).
- **F15 mismatch** resolved by source investigation of jszip defaults rather than dismissing the fixture; classified 8.1.
- F15's captured mojibake string renders differently across console encodings; the load-bearing fact is that the resolved text differs from the source word while the import reports success.
- **Cross-references (by report id only; those files not opened or modified):** `docx-content-fidelity` (footnotes/comments/textbox semantics underlying 8.4a), `docx-import-flow` (caller UX context), `chapter-splitting-strategies` (strategy A–D context for 8.7), `metadata-and-book-structure` (identifier handling context for §6).
- Harness artifacts (bundle, fixtures, runner, raw `results.jsonl`) retained in `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\robustness\` for reproducibility; nothing outside `.pipeline\reports\error-handling-and-robustness.md` was written in the repo (verified by `git status` at report time).