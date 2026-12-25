# AUDIT/VERIFICATION PLAN — `error-handling-and-robustness`

**Repo:** `C:\Projects\Chronicle` @ `fd1de43 "DocX Import"`
**Report output (ONLY file to write):** `C:\Projects\Chronicle\.pipeline\reports\error-handling-and-robustness.md`
**Scratch (throwaway tooling only, outside repo):** `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\`

## 0. Hard constraints (restate — binding for the executor)

1. **DO NOT modify any application source code.** This engagement is verification + reporting only. The only file created/modified inside the repo is the report at `.pipeline\reports\error-handling-and-robustness.md`. Do not touch `.pipeline\plans\*` files of other findings or other findings' reports.
2. Scratch tooling/fixtures/bundles go **only** under `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\`. Nothing may be installed into or written to the repo (`npm install` must use `--prefix` pointing at the scratch dir, if used at all).
3. **LITERAL-EXTRACTION RULE (mandatory):** when the report quotes any error message, regex, or literal (app error strings, JSZip error strings, notification templates), the exact text must be **extracted programmatically from source files or from captured runtime output** (read tool / grep / script print). **Never retype it from memory or from this plan.** This plan's quoted strings are for orientation only; re-extract before they enter the report (a previous audit plan was corrupted by retyped literals).
4. The audit must be **fully executable offline/statically**. The dynamic harness is best-effort: if `jsdom` cannot be installed (no network), the static trace + the network-free dynamic probes below still produce the complete report.
5. No fixes, no patches, no "suggested diffs" applied to source. Suggestions may appear in the report as prose only.

## 1. Scope

Verify error handling, edge cases, and resource lifecycle of the DOCX import feature added in `fd1de43`:

- `src/services/epub/docxImporter.ts` — `isDocxFile` (L73–76), `parseCoreProperties` (L154–189), `parseStylesMap` (L194–227), `parseNumberingMap` (L278–317), `parseDocumentRels` (L327–356), `parseRun` image handling (L409–424), `collectBodyElements` (L660–673), `splitDocxBlocksIntoChapters` fallbacks (L733–967), `parseDocxToBook` (L973–1290).
- `src/context/EpubContext.tsx` — the three import call sites: `loadAnyFile` (declared L1887; DOCX branch L1950–2009; catch L2054–2059), `openLocalDocument` (declared L2064; DOCX branch L2158–2227; catch L2283–2294), `loadFromCloud` (declared L3217; DOCX branch L3363–3454; catch L3532–3543); `closeOpenFile` (L1792+).
- Entry-point extension filters: `src/App.tsx` (L171–184 drag filter, L207 accept), `src/components/Welcome/WelcomeScreen.tsx` (L44–61, L73), `src/components/Header.tsx` (L344), `src/components/Library/LibraryView.tsx` (L169), `src/components/Cloud/CloudFileBrowserModal.tsx` (L266), `src/services/cloud/webdavClient.ts` (L336–358 classification).
- Blob-URL lifecycle repo-wide (`createObjectURL` / `revokeObjectURL` grep), plus `src/services/native/tauriFs.ts` (`readLocalBinaryFile` L195–201; paired create/revoke in `triggerBrowserDownload` L83–92) and `src/services/epub/projectFormat.ts` (L341–353, comparative pattern).

Out of scope (cross-reference only): content-fidelity gaps owned by the fidelity audit (footnotes/textboxes/comments/tracked-changes semantics), EPUB export correctness, UI polish.

## 2. Verified reconnaissance facts (already confirmed by the planning session — re-verify cheaply, then build on these)

> Line numbers below were read directly from the working tree at planning time. The executor should re-confirm the anchors with grep before citing them, but need not re-derive them.

### 2.1 `parseDocxToBook` throw/catch/fallback inventory (`docxImporter.ts`)

| # | Location | Mechanism | Exact behavior (re-extract literals per rule 3) |
|---|----------|-----------|--------------------------------------------------|
| T1 | L977 `await JSZip.loadAsync(data)` | **No try/catch** — error propagates to caller | Rejection text comes from jszip 3.10.1 (see §2.4); reaches user via caller's catch |
| T2 | L979–982 | `throw` when `zip.file('word/document.xml')` is null | App-authored message (grep `Invalid DOCX file:` → 3 sites) |
| T3 | L984–990 `Promise.all([...])` | No try/catch; optional parts use `zip.file(...)?.async('string')` | A CRC-failing entry rejects inside `Promise.all` (jszip `load.js:22` literal); propagates |
| T4 | L992–995 → sub-parsers | `parseCoreProperties` L154, `parseStylesMap` L194, `parseNumberingMap` L278, `parseDocumentRels` L327 | All take `string \| undefined`; early-return empty on undefined (L155, L196, L280, L330); each has `try { DOMParser … } catch { /* ignore */ }` (L156–188, L198–224, L282–314, L332–353) **and** a `parsererror` check (L160, L202, L286, L336) → malformed styles/numbering/rels/core degrade silently to empty maps |
| T5 | L1009–1010 | `if (!mediaEntry) continue;` | Image rel pointing at a missing zip entry → **silently skipped**; no `<img>` emitted because `mediaHrefByZipPath` is never set for it (see L1022 + L416–422) |
| T6 | L1047–1051 | DOMParser of `document.xml` + `querySelector('parsererror')` check → `throw` | **Parsererror detection IS present for the main document** (contrary to the suspicion in the finding prompt — verify dynamically with fixtures F7/F8; the "silent garbage book" risk is limited to the sub-parsers, which also check parsererror, so the real risk is *silent degradation*, not silent garbage) |
| T7 | L1053–1056 | `throw` when `w:body` missing | App-authored message |
| F1 | L955–964 (strategy D) | Empty/absent content → **no throw**: single placeholder chapter (`Begin writing here...` placeholder literal — extract from L962) | Empty `<w:body/>` ⇒ deterministic one-chapter book |
| F2 | L409–424 `parseRun` | Missing asset href → no `<img>` (no throw, no notification) | Silent per-image drop |
| F3 | L345–349 `parseDocumentRels` | Image branch does **not** check `TargetMode` (only the hyperlink branch does, L345) | External image rel → target run through `normalizeZipPath` (L135–149) into a bogus `word/…` path → zip lookup misses → skipped via T5. Verify exact normalized shape dynamically (fixture F11) |
| F4 | L660–673 `collectBodyElements` | Only top-level `p` / `tbl` / `sdt` unwrapped; everything else ignored | Textboxes (`w:txbxContent`), footnotes (`footnotes.xml` never read — L984–990 loads only 5 parts), comments (`comments.xml` never read) → **silent content drops** (cross-ref fidelity audit; error-handling angle: success notification still claims a full import) |

Also note: `parseDocxToBook` contains exactly **three** app-authored `throw` sites (L981, L1050, L1055 — confirm via `grep -n "throw" docxImporter.ts`).

### 2.2 Caller error handling (`EpubContext.tsx`) — verified

| Call site | try | parse call | catch | finally | State-mutation-on-failure? |
|-----------|-----|-----------|-------|---------|---------------------------|
| `loadAnyFile` | L1904 | L1952–1953 (`parseDocxToBook(buffer, file.name)`) | L2054–2056: `console.error` + notification `Failed to open file: ${err?.message \|\| 'Unknown error'}` (extract exact template) | L2057–2059 `setIsLoading(false)` | **No** — all `set*`/session creation (L1957+) run only after parse resolves |
| `openLocalDocument` | L2099 | L2160–2161; file read `readLocalBinaryFile` L2101 (throws `Native file system operations are only supported in desktop app mode.` at `tauriFs.ts` L197; Tauri `invoke` errors propagate) | L2283–2291: same notification template; on `isRestore` also `clearDesktopSession()` + optional welcome modal (L2285–2290) | L2292–2294 | **No** |
| `loadFromCloud` | L3248 | L3365–3366 (`await blob.arrayBuffer()` inline); `downloadFile` L3284 failure → outer catch; `getFileMetadata` has its **own inner try/catch** L3253–3257 (console.warn only, continue with null meta — acceptable) | L3532–3540: notification `Failed to open cloud manuscript: ${err?.message \|\| 'Unknown error'}` (extract exact template); same isRestore cleanup | L3541–3543 | **No** |

All three are `async` functions with internal try/catch/finally; no unhandled-rejection path identified at these sites. Verify no other `parseDocxToBook` callers exist (`grep -rn "parseDocxToBook" src` → only `EpubContext.tsx` L61 import + L1953/L2161/L3366).

### 2.3 Detection (`isDocxFile`, L73–76)

Extension-only: `name.toLowerCase().endsWith('.docx')`. Static expectations to verify (F13): `BOOK.DOCX` → true; `book.doc` → false; no-extension → false; `notes.docx.zip` → false; `" docx "`/trailing space → false; `File` object uses `.name` (L74). Context that limits impact: every entry point pre-filters (App.tsx L172–180 & L207, WelcomeScreen L49–59 & L73, Header L344, LibraryView L169, CloudFileBrowserModal L266 all list `.docx` case-insensitively via `accept` or `toLowerCase().endsWith`), and webdavClient classification (L336–345) is also lowercased. **Residual gap to note:** drag-and-drop of a rejected extension is **silently ignored — no notification** (App.tsx L172–183, WelcomeScreen L49–60 have `if` with no `else`); a `.doc` dropped by a user gets zero feedback. Minor severity, but user-visible.

### 2.4 JSZip 3.10.1 error literals (extracted from `node_modules/jszip` during recon — re-extract per rule 3 before quoting)

- `lib/zipEntries.js:167`: `Can't find end of central directory : is this a zip file ? …` (with docs-URL suffix — confirmed at runtime)
- `lib/zipEntries.js:170`: `Corrupted zip: can't find end of central directory`
- `lib/load.js:22`: `Corrupted zip : CRC32 mismatch`
- `lib/reader/DataReader.js:26`: `End of data reached (data length = …). Corrupted zip ?`

Runtime-confirmed already (reproducible with the harness): random bytes and an OLE header (`D0 CF 11 E0 A1 B1 1A E1`) both reject with the L167 literal; a zip lacking `word/document.xml` rejects with the app's own message. So the user-facing failure text for invalid/non-zip input is a raw JSZip string (includes a stuk.github.io URL) — **confusing but non-crashing**; note as quality concern (minor).

### 2.5 Resource lifecycle (grep-verified)

- **DOCX import path creates exactly one `URL.createObjectURL` per embedded image**: `docxImporter.ts` L1025–1026 (`new Blob(...)` + `URL.createObjectURL`), stored on `assets[].blobUrl` (L1034) and consumed by `injectAssetUrls` (`htmlUtils.ts` L164–235, maps `fullPath`→`blobUrl` into chapter HTML for editor display).
- **No `revokeObjectURL` anywhere in `docxImporter.ts`**, and `closeOpenFile` (`EpubContext.tsx` L1792+) does not revoke asset blob URLs when a session is closed.
- Repo-wide, revokes exist only in ephemeral click-to-download flows: `tauriFs.ts` L91, `EpubContext.tsx` L3953, `qwenTtsEngine.ts` (several), `CoverStudio.tsx` L515/L522, `pdfBookTypesetter.ts` L533/L724, `libraryStorage.ts` L122/L129/L134. Long-lived asset blob URLs are also never revoked in `projectFormat.ts` L343 (the `.chronicle` load path), `epubParser.ts` L177, `AssetManager.tsx` L26, `WysiwygEditor.tsx` L2223 → **systemic app-wide pattern, not a DOCX-specific regression**.
- Failure-path twist to verify/cite: image extraction (L1004–1044) runs **before** `document.xml` is parsed (L1047). A `parsererror` throw at L1050 or missing-body throw at L1055 therefore **leaks the already-created blob URLs with zero consumers** (dynamic check possible in harness: count `URL.createObjectURL` calls via monkey-patch on a fixture that fails after image extraction).
- Cloud path: `blob.arrayBuffer()` (L3285) — no URL created, fine. Tauri read path: plain `Uint8Array`, no URLs, fine.
- Node environment fact (verified): Node v22.23.3 provides `Blob` and `URL.createObjectURL` (returns `blob:nodedata:…`) but **not** `DOMParser`.

### 2.6 IDs / collisions (verified)

Generated per import, all **deterministic**: `img-N` (L1019, counter L1004/L1020), `chapter-N` (L1142), `toc-chapter-N` (L1171), `navpoint-N` (L1217), fixed ids `style`/`nav`/`ncx`/`pub-id`. Duplicate image rels to the same zip path are deduped via `seenMediaPaths` (L1002, L1006–1007); two distinct rel ids pointing at the same media both resolve to the same href (map keyed by zip path, L1022) — both render, no id clash. Book identifier: `normalizeBookIdentifier()` (L1099) → fresh `crypto.randomUUID()` per import (`epubExporter.ts` L41–56) — distinct per import, so two sessions importing the same file get distinct book URNs and identical-but-book-scoped chapter ids. **No cross-book id registry exists; no collision vector found statically.** `w:bookmarkStart` is never processed (grep `bookmark` in `src/services/epub` → no importer hits) → no bookmark ids generated at all (fidelity cross-ref). Verify with F14 (id uniqueness at 90+ chapters) and F10/F11 (duplicate/external image rels).

### 2.7 Scale (assess, don't fix)

No streaming anywhere: whole file → `ArrayBuffer` → in-memory JSZip → full DOM tree via `DOMParser` → per-chapter HTML strings; final EPUB package built fully in memory (`rawFiles`, L998+, L1178/L1187/L1202/L1225/L1252). Image bytes are retained ~3× per image (`rawFiles` entry L1023, `assets[].data` L1035, `Blob` L1025). Same pattern as `epubParser`/`projectFormat`, so it is atypical only if a stress fixture misbehaves. Rank **minor** unless F14 (90+ chapters) or a large-image fixture shows pathological time/memory (>10 s or multi-hundred-MB at novel-scale inputs would be major).

## 3. Method

### Phase A — Static trace (primary; requires no network)

**A1.** Re-confirm anchors: `grep -n "throw\|catch\|parsererror\|createObjectURL\|revokeObjectURL" src/services/epub/docxImporter.ts`; `grep -n "parseDocxToBook\|isDocxFile" -r src`; read `docxImporter.ts` L73–76, L154–194, L278–356, L955–967, L973–1064, L1099–1104, L1140–1145; `EpubContext.tsx` L1887–1910, L1950–1960, L2054–2059, L2099–2105, L2158–2167, L2283–2294, L3248–3257, L3284–3286, L3363–3367, L3532–3543, L1792–1817.

**A2.** Build the **failure-mode → code path → user-visible outcome table** (skeleton below; fill every row from source + §2 facts; quote literals per rule 3):

| Failure mode | Code path (file:line) | Throw/catch/fallback | User-visible outcome |
|---|---|---|---|
| Not a zip (random bytes / OLE `.doc` renamed) | `docxImporter.ts:977` → jszip | propagates | error notification with raw jszip text (`EpubContext.tsx:2056/2291/3540` template) |
| Truncated zip | `docxImporter.ts:977` | propagates | same class |
| CRC corruption in one part | `docxImporter.ts:984–990` | propagates via Promise.all | same class |
| Missing `word/document.xml` | `docxImporter.ts:979–982` | app throw | app-authored message in notification |
| Malformed `document.xml` | `docxImporter.ts:1047–1051` | parsererror → app throw | app-authored message |
| Missing `w:body` | `docxImporter.ts:1053–1056` | app throw | app-authored message |
| Empty `<w:body/>` / whitespace-only doc | `docxImporter.ts:955–964` | strategy-D fallback | success: 1 placeholder chapter (placeholder literal extracted from L962) |
| Missing styles.xml / numbering.xml / rels / core.xml | L155/L196/L280/L330 + callers L992–995 | silent empty-map fallback | success, degraded formatting (headings/lists/images absent) |
| Malformed styles/numbering/rels/core XML | L160/L202/L286/L336 | parsererror → silent empty map | success, degraded formatting, **no notification** |
| Image rel → missing zip entry | L1009–1010 + L416–422 | silent skip | image silently absent from chapter |
| Image rel → external `TargetMode` | L347–349 (no mode check) → L135–149 → L1009 | silent skip (bogus path) | image silently absent |
| Footnotes/comments/textboxes present | L984–990 (parts never read), L660–673 | silent drop | success notification claims full import; content missing (cross-ref fidelity audit) |
| `.doc` / wrong-extension dropped via drag-drop | `App.tsx:172–183`, `WelcomeScreen.tsx:49–60` | `if` with no `else` | **nothing happens, no notification** |
| Tauri read failure (missing/unreadable file) | `tauriFs.ts:195–201` → `EpubContext.tsx:2101` | propagates | `Failed to open file: <invoke error>` |
| Cloud download failure | `EpubContext.tsx:3284` | propagates | `Failed to open cloud manuscript: …` |
| Parse succeeds but save/state side-effects fail inside try | e.g. `recordToLibrary`/`saveDesktopSession` L1993–2003, L2205–2215 | caught by open-failure catch | misleading "Failed to open file" though import succeeded (note; check reachability) |

**A3.** For each row, decide (statically) whether failure becomes **user-visible**; rows with "silent" outcome are findings.

**A4.** Leak quantification write-up (numbers from §2.5; count sites with grep output saved as evidence): 1 createObjectURL site in the import path (L1026); 0 revokes in the feature; per import = N images × (1 blob URL + 1 Blob + 3 byte copies); re-import k times = k×N URLs retained until page unload; failure-after-extraction leaks N URLs with no consumer; `closeOpenFile` retains them too. State severity per rubric (§6).

### Phase B — Dynamic harness (best-effort; network-free parts are mandatory, jsdom parts optional)

**B1. Bundle (verified working, ~125 ms):** from repo root run
`node_modules\.bin\rolldown src\services\epub\docxImporter.ts -o C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\docxImporter.bundle.mjs -f esm -p node`
(rolldown v1.2.9 confirmed; bundle is 345 kB and inlines jszip + importer deps; output goes to scratch only.)

**B2. Polyfills (`scratch/polyfills.mjs`):** import the bundle **after** setting globals. `Blob` and `URL.createObjectURL` exist natively in Node 22 (verified). `DOMParser`/`XMLSerializer` do **not** (verified: minimal valid docx → `ReferenceError: DOMParser is not defined` at the L1047–1048 site). Best-effort: `npm install jsdom --prefix C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit` and wire `globalThis.DOMParser = dom.window.DOMParser` etc.; **if the install fails, proceed anyway** — fixtures that reach DOM parsing are then marked "dynamic: blocked (no DOMParser)" and covered statically instead. Do not stub a fake DOMParser — a wrong parser would fabricate results.

**B3. Fixture builder (`scratch/build-fixtures.mjs`):** import jszip from the repo (`import JSZip from 'file:///C:/Projects/Chronicle/node_modules/jszip/lib/index.js'` — verified working) and emit each fixture under `scratch/fixtures/`. **Extract all OOXML boilerplate literals (namespace URIs, element names, rel types) from `docxImporter.ts`/fixture templates by copying from source/known-good strings in the builder script — never retype app-facing messages.**

**B4. Runner (`scratch/run.mjs`):** for each fixture call `parseDocxToBook(bytes, name)` (also once with an `ArrayBuffer` copy — verified equivalent input acceptance) and print `RESOLVED {title, chapters, assets, ids}` or `THREW {name, message}` with the message **printed raw** (copy from output into report per rule 3). Also monkey-patch `URL.createObjectURL`/`revokeObjectURL` counters around each run to measure leaks (works with Node's native implementations).

**B5. Already-confirmed dynamic results (reproduce as sanity check, then extend):**
- random bytes & OLE-header bytes → THREW `Can't find end of central directory : is this a zip file ? …` (jszip literal, with docs URL).
- zip without `word/document.xml` → THREW the app's `Invalid DOCX file: word/document.xml was not found.` literal.
- minimal valid docx (document.xml only) without DOMParser → `ReferenceError: DOMParser is not defined` (proves jsdom requirement; with jsdom it should RESOLVE to 1 chapter containing "Hello").
- `ArrayBuffer` input accepted up to the same point.

### Adversarial fixture list (build all; 14 cases)

| ID | Fixture (construction) | Static prediction (from §2) | PASS iff |
|----|------------------------|------------------------------|----------|
| F1 | Valid tiny docx: `[Content_Types].xml` (minimal) + `word/document.xml` with 2 paragraphs + `docProps/core.xml` (title/creator) | RESOLVE; title from core.xml; 1 chapter (strategy D, no headings); words counted | RESOLVED, title matches core literal, chapters ≥ 1, no throw |
| F2 | Random bytes (e.g. 4 KB `crypto.randomBytes`) named `x.docx` | THREW jszip central-directory literal | THREW, message contains extracted jszip literal; no partial state |
| F3 | OLE header bytes `D0 CF 11 E0 A1 B1 1A E1` + padding (real `.doc` renamed) | THREW same literal as F2 | THREW (already reproduced in recon) |
| F4 | Valid zip from F1 truncated: drop last 300 bytes | THREW jszip corrupted/truncated literal (which one — capture exactly) | THREW with an extracted jszip literal |
| F5 | Valid zip **without** `word/document.xml` (include styles.xml so it's plausibly Word-like) | THREW app literal (L981) | THREW, message === extracted L981 literal (already reproduced) |
| F6 | `word/document.xml` = empty string `''` | DOMParser on empty XML → parsererror → THREW app literal (L1050). (Chrome: empty doc → parsererror element; `querySelector('parsererror')` matches it. Verify with jsdom; note any browser-vs-jsdom divergence in report.) | THREW L1050 literal, or documented divergence |
| F7 | `word/document.xml` = well-formed header but **unterminated** `<w:p><w:r><w:t>hi</w:t></w:r>` (no closing tags) | THREW app literal (L1050) via parsererror check | THREW L1050 literal |
| F8 | `word/document.xml` valid XML with `<w:body/>` (empty body) | RESOLVE; exactly 1 chapter; html contains the strategy-D placeholder (extract literal from L962) + title `<h1>` | RESOLVED, chapters === 1, placeholder present, no throw |
| F9 | Zip with `word/document.xml` only (no styles/numbering/rels/core) | RESOLVE; no headings/lists/images possible; title from filename (`probe.docx` → cleaned title logic L1067–1079) | RESOLVED, assets === 1 (style.css only), no throw |
| F10 | F1 + `word/_rels/document.xml.rels` with image rel `rId1 → media/image1.png` + a `<w:drawing>` run referencing it, **but the zip omits** `word/media/image1.png` | RESOLVE; chapter HTML contains **no** `<img>`; text intact (T5 + L416–422) | RESOLVED, `assets` has no image, chapter text unchanged |
| F11 | F10 but rel is `TargetMode="External" Target="https://example.com/i.png"` (image type) | RESOLVE; image skipped; capture the bogus normalized path shape produced by `normalizeZipPath` (L135–149) — document exact value in report (evidence that external rels can't match a zip entry) | RESOLVED, no `<img>`, no throw |
| F12 | `word/document.xml` with only whitespace paragraphs (`<w:p><w:r><w:t>   </w:t></w:r></w:p>` ×3) | RESOLVE; 1 placeholder chapter (same path as F8 via L957 filter) | RESOLVED, chapters === 1, placeholder |
| F13 | `isDocxFile` pure-function matrix (no zip needed): `BOOK.DOCX`→?, `book.doc`→?, `noext`→?, `notes.docx.zip`→?, `.docx`→?, `' book.docx '`→?, `new File([], 'A.DOCX')`→? | Extension-only semantics (L73–76): all `*.docx` case-insensitive true; everything else false | Exact boolean matrix matches static reading; record table in report |
| F14 | Stress (light): 95 `Heading1`-styled paragraphs (`<w:pStyle w:val="Heading1"/>` + styles.xml mapping via L260–266 name regex — use a style **named** "Heading 1" to hit the name match) + one image rel to a real 1×1 PNG entry | RESOLVE; chapters === 95 (+ possible intro handling), ids `chapter-1..95` unique, `img-1` present exactly once, asset blob URL count === 1 via B4 counters; record wall time | RESOLVED, ids unique & deterministic, time recorded (flag if > 10 s → escalate §2.7) |

Optional F15 (only if time permits): STORED-compressed zip entry with a flipped byte inside the data → expect jszip `Corrupted zip : CRC32 mismatch` literal via the L984–990 `Promise.all` path.

**Mismatch rule:** any fixture whose dynamic result contradicts its static prediction is a **FAIL candidate** — investigate which side is wrong (report both the prediction source line and the runtime output, literals extracted per rule 3), then classify severity via §6.

**Caller-level dynamic scope:** the three `EpubContext` call sites cannot be executed headlessly (React + Tauri + WebDAV). Verify them **statically** (Phase A2 table) and, if a fixture throws in the harness, state that the caller contract is "message surfaces via the extracted notification template" citing `EpubContext.tsx` L2056/L2291/L3540. Do not attempt to render React.

## 4. Resource-leak quantification (required report section)

Report must contain, with grep/command evidence:
1. `createObjectURL` site count in the DOCX import path: **1** (`docxImporter.ts:1026`); repo-wide counts from the grep (list files/lines; distinguish revoked vs never-revoked sites).
2. Per-import leak: N images → N blob URLs + N `Blob`s retained; bytes held ≈3× per image (L1023 rawFiles, L1035 data, L1025 Blob).
3. Failure-path leak: throws at L1050/L1055 occur **after** the image loop → N orphaned URLs (harness counter evidence from F7-with-image variant if built; else static argument with line refs).
4. Accumulation: `closeOpenFile` (L1792+) never revokes; re-import k× → k×N URLs + byte copies until page reload. Magnitude for a realistic novel (0–50 images, occasional re-imports): bounded but monotone; for image-heavy documents (illustrated novels, 100s of images) it grows linearly.
5. Systemic context: identical never-revoke pattern in `projectFormat.ts:343`, `epubParser.ts:177`, `AssetManager.tsx:26`, `WysiwygEditor.tsx:2223` → the DOCX feature follows the house pattern; do not blame it as a regression, but do note it.

## 5. ID-collision & scale sections (required report content)

- IDs: table of all generated ids with site lines (from §2.6); conclusion "no collision vector within a book; cross-session imports isolated; identifier randomized per import (`epubExporter.ts:44–45`)"; F14 as evidence; note `bookmarkStart` not implemented (fidelity cross-ref).
- Scale: §2.7 assessment; F14 timing as the only empirical data point; rank minor unless data says otherwise.

## 6. Verdict rubric (apply mechanically in the report)

- **critical** — crash, unhandled promise rejection, or silent loss of *user data/edits* without any notification. (Import-time fidelity drops like footnotes are classified here **only if** the fidelity audit's scope note is absent; otherwise classify **major** under error-handling scope and cross-reference the fidelity audit to avoid double-counting — state the choice explicitly.)
- **major** — confusing/misleading failure text with real user impact (e.g. raw jszip string with a docs URL, "Failed to open file" for a post-parse side-effect failure), or a leak with demonstrated real impact (measured URLs/bytes), or silent content drops masked by a success notification.
- **minor** — theoretical or bounded issues: extension-only detection given entry-point filters, silent drag-drop ignore, deep-nesting/memory theoreticals, jsdom-vs-browser parsererror divergence notes.
- **Overall verdict:** PASS (no major+), PASS-WITH-CONCERNS (major(s) present, nothing critical, failures generally user-visible), FAIL (any critical: crash/unhandled rejection confirmed, or session state corrupted on failure, or silent data loss without notification that the rubric places at critical). Every ranked issue must carry `file:line` evidence and, where dynamic, the captured output.

Expected leaning from recon (the executor must confirm, not assume): no critical at the parser level (all three callers catch + notify + no pre-parse state mutation; parsererror detection present at all five parse sites) → likely PASS-WITH-CONCERNS driven by: raw jszip message quality, silent fidelity drops, never-revoked blob URLs, silent drag-drop ignore.

## 7. Report structure — `.pipeline/reports/error-handling-and-robustness.md`

1. **Scope** — what was audited (files + line anchors), what was delegated elsewhere (fidelity audit).
2. **Method** — static trace + harness description (bundle command, polyfill status, jsdom availability), literal-extraction rule statement.
3. **Failure-mode table** — the §3/A2 table, fully filled, every literal extracted.
4. **Fixture results** — per fixture: construction, static prediction (with source line), dynamic result (raw captured output), PASS/FAIL verdict; note blocked (no-DOMParser) fixtures explicitly.
5. **Resource lifecycle analysis** — §4 content with grep evidence and counters.
6. **ID-collision analysis** — §5 content.
7. **Scale assessment** — §5 content + F14 timing.
8. **Ranked issues** — each: severity (rubric §6), title, `file:line` evidence, user-visible impact, repro (fixture id), suggested-direction prose only (no code changes).
9. **Verdict** — PASS / PASS-WITH-CONCERNS / FAIL with one-paragraph justification mapped to rubric.
10. **Notes** — jsdom availability, browser-vs-jsdom parsererror caveats, cross-references to other findings' reports (by id only; do not open/edit their files).

## 8. Execution checklist for the implementer

1. [ ] Re-verify anchors (§2 line numbers) with grep/read; correct any drift in the report.
2. [ ] Phase A static trace + failure-mode table complete (all rows filled, literals extracted from source).
3. [ ] Phase B: bundle to scratch (command in §3/B1); run network-free probes (F2/F3/F5/F13 + caller-contract notes).
4. [ ] Attempt `npm install jsdom --prefix <scratch>`; if successful, run F1, F4, F6–F12, F14 (+ optional F15) with polyfills; if not, mark blocked and rely on static trace.
5. [ ] Leak counters (B4) recorded for at least one successful and one failure fixture.
6. [ ] Write the report per §7 — the ONLY repo file touched.
7. [ ] Confirm via `git status` that no application file changed (only the new report file appears).
8. [ ] Final sanity: no retyped literals anywhere in the report (spot-check every quoted string against its source with grep).