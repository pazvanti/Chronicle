# AUDIT PLAN — `docx-import-flow`: DOCX import entry points and session wiring

> **TYPE: AUDIT / VERIFICATION PLAN — NO CODE CHANGES.**
> The implementer (`plan-implementer`) must NOT edit, create, or delete any application
> source file (`src/**`, `src-tauri/**`, `package.json`, lockfiles, configs). The ONLY
> writable locations are:
> 1. The audit report: `C:\Projects\Chronicle\.pipeline\reports\docx-import-flow.md`
> 2. The scratch dir: `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\` (optional dynamic checks only)
> If any step seems to require a source edit, STOP and record it as a finding instead.

Baseline repo state (verified by planner): commit `fd1de43` ("DocX Import"), clean tree,
Node v22.23.3, Windows. All line numbers below were verified against that commit; the
implementer must re-verify each cited range before quoting it (line drift = note it).

---

## 1. Objective

Verify (static audit, optional best-effort dynamic probe) that:

1. **Every user-facing entry point** that can receive a `.docx` file routes it into
   `parseDocxToBook` (`src/services/epub/docxImporter.ts` L973–1290) — either directly or
   via one of the three context call sites in `src/context/EpubContext.tsx`.
2. **The session wiring after parse is correct and consistent** across the three call sites:
   - session created with `isDirty = true` and a `"<name>.chronicle"` save target
     (the **original DOCX is never overwritten** — read-only guarantee),
   - the `"Imported DOCX \"…\" (N chapters)! Ready to edit and save as .chronicle"`
     success notification is shown,
   - the book is recorded to the library with `fileType: 'docx'`,
   - parse failures surface a user-visible error (`Failed to open file: …`), not a crash
     or a silent empty book.
3. Report every inconsistency (e.g. an entry point missing `.docx` support, or divergent
   session wiring between call sites), with severity and `file:line` evidence.

## 2. Success criteria (what "done" means)

- [ ] Report written to `C:\Projects\Chronicle\.pipeline\reports\docx-import-flow.md`
      with the exact section structure in §8 below.
- [ ] Entry-point coverage matrix (§8) has one row per entry surface listed in Step 3,
      each with verified `file:line` evidence for `.docx` acceptance and for the context
      function invoked.
- [ ] Session-wiring trace (§8) covers all three `parseDocxToBook` call sites
      (EpubContext.tsx ~L1950, ~L2158, ~L3363) attribute-by-attribute.
- [ ] Read-only guarantee explicitly verified (Step 6): no code path in the import flow
      writes to the original `.docx`.
- [ ] Every claim in the report cites `path:line` (verified by the implementer) or an
      exact command + observed output.
- [ ] Verdict rendered per rubric (§7) for **each entry point** ("does DOCX import work
      end-to-end from this entry point: YES / PARTIAL / NO").
- [ ] Zero modifications outside `.pipeline\reports\` and the scratch dir (verify with
      `git status --porcelain` at the end; output must be empty except nothing at all —
      the report lives under `.pipeline\` which is expected; note its presence).
- [ ] No application code edited (restated: **no code changes, period**).

---

## 3. Ordered audit steps

### Step 0 — Baseline evidence

```powershell
cd C:\Projects\Chronicle
git rev-parse HEAD          # expect fd1de43... ("DocX Import")
git status --porcelain      # expect empty (record anything unexpected)
```
Record HEAD sha, date, and status output in the report's Method section.

### Step 1 — The parser contract (`src/services/epub/docxImporter.ts`)

Read and record:
- `isDocxFile` **L73–76**: extension-only, case-insensitive `.docx` on `File` or `string`.
  Note: no MIME check; `.doc`/`.docm` NOT matched. (Feeds Step 7 checklist.)
- `parseDocxToBook` **L973–1290**:
  - throws `'Invalid DOCX file: word/document.xml was not found.'` (~L981),
    `'…failed to parse word/document.xml.'` (~L1050), `'…document body is missing.'` (~L1055);
  - returns `EpubBook` with `originalFileName: ${baseFileName}.chronicle` (~L1278);
  - browser deps: `JSZip`, `DOMParser`, `URL.createObjectURL` (note for Step 9 harness).
- Companion classifier `isMarkdownFile` at `src/services/epub/markdownImporter.ts` **L38**.
- `splitDocxBlocksIntoChapters` L733–967 exists but is **out of scope** (finding
  `chapter-splitting-strategies`); do not audit split quality here.

Evidence to record: quoted signatures + throw messages with line numbers.

### Step 2 — The three call sites in `src/context/EpubContext.tsx`

Grep to confirm there are exactly three (record output):
```
rg -n "parseDocxToBook|isDocxFile" src/
```
Expected: import at L61; call sites ~L1950–1953 (loadAnyFile), ~L2158–2161
(openLocalDocument), ~L3363–3366 (loadFromCloud). If a 4th call site exists, audit it too
and flag it.

For **each** site, read the full branch and fill in a trace row (table in §8) with:

| Attribute | loadAnyFile (browser File) | openLocalDocument (Tauri) | loadFromCloud (WebDAV) |
|---|---|---|---|
| fn signature line | L1887 (`(file: File, force?)`) | L2064–2070 (`(targetPath?, _force=false, initialChapterId?, isRestore=false)`) | L3217–3225 (`(href, filename, force=false, relativePath?, restoreChapterId?, isRestore=false)`) |
| bytes source | `file.arrayBuffer()` | `readLocalBinaryFile(filePath)` L2101 | `downloadFile` L3284 + `blob.arrayBuffer()` L3285 |
| dispatch | `isMarkdownFile(file) \|\| isDocxFile(file)` L1950 | same on `fileName` L2158 | on `filename`/`storedPath` (verify ~L3363) |
| chronicle/dest name | `nativePath.replace(extRe,'.chronicle')` L1955–1956 (`chroniclePath = null` in browser) | `filePath.replace(extRe,'.chronicle')` L2166–2167 | `storedPath.replace(extRe,'.chronicle')` L3371–3372 (`destCloudName`) |
| createSessionFromBook args | L1957–1964: `('local', chroniclePath, null, dirty=true, firstChapterId)` | L2169–2176: `('local', chroniclePath, null, dirty=true, targetChapterId)` | L3374–3383: `('cloud', null, destCloudName, dirty=true, targetChapterId, undefined, cloudMeta)` |
| session local/cloud refs | `setLocalFilePath(chroniclePath)` L1982–1983 | L2194–2195 | `setCloudFileName(destCloudName)` + `setCloudHrefRef(href)` L3413–3423 |
| dirty setter | `setIsDirty(true)` L1990 (**guarded** wrapper L1084–1092) + `isDirtyRef` L1991 | `setIsDirtyState(true)` L2202 (raw) + ref L2203 | `setIsDirtyState(true)` L3440 (raw) + ref L3441 |
| view mode | `setViewModeState('editor')` L1992 | L2204 | L3442 |
| desktop-session save | `saveDesktopSession(chroniclePath, …)` **guarded** `isTauri() && chroniclePath` L1993–1995 | `saveDesktopSession(filePath, targetChapterId)` L2205–2207 — **saves the ORIGINAL .docx path** ⚠ | `saveCloudDesktopSession(href, destCloudName, targetChapterId)` L3425–3426 ⚠ |
| recordToLibrary | L1996–2003: `('local', chroniclePath, null, null, isDocx?'docx':'markdown')` | L2208–2215: same shape | L3428–3435: `('cloud', null, href, destCloudName, isDocx?'docx':'markdown')` |
| success notification | L2004–2009 `Imported DOCX "…" (N chapters)! Ready to edit and save as .chronicle` | L2220–2227 same text; `isRestore` variant `Resumed "…"` L2216–2219 | L3443–3452+ (`…from WebDAV`; Resumed variant L3443–3446) |
| error handling | shared catch L2054–2056 → `Failed to open file: ${err?.message}` | catch L2283–2294; `isRestore` → `clearDesktopSession()` + welcome modal L2285–2290; error toast L2291 | verify catch (~L3455–3540; record exact lines) |

Also record `createSessionFromBook` signature **L1438–1452+** (param meanings:
`newBook, target, localPath, cloudName, dirty, chapterId?, cssText?, cloudMeta?`) and
`recordToLibrary` **L714–767** (id = `local:${filePath}` / `cloud:${cloudHref}`; failures
are `console.warn` only — non-fatal by design).

**Known-suspect items to adjudicate with evidence (do not assume, verify):**
- **S1** `openLocalDocument` L2205–2206 persists the desktop session under the **original
  `.docx` path**, while the session's `localFilePath` is `chroniclePath` (L2172, L2194–2195)
  and `loadAnyFile` persists `chroniclePath` (L1993–1994). Trace the consequence through
  restore (Step 5, S2/S3 rows): on next launch `restorePreviousSession` L3599–3616 calls
  `openLocalDocumentRef.current(session.filePath, true, session.activeChapterId, true)`
  (L3615) with the `.docx` → the DOCX is **re-imported from scratch**; any `.chronicle` the
  user already saved is silently ignored (saved work appears lost), and the stored
  `activeChapterId` may not match regenerated chapter IDs (check ID generation in
  docxImporter — deterministic vs random — and the fallback at L2163–2165).
- **S2** `loadAnyFile` L1993–1994 persists `chroniclePath` even though that file does not
  exist yet (user has not saved). Restore L3601–3612: `checkLocalFileExists` false →
  `clearDesktopSession()` + welcome modal. Net effect: a Tauri import via the File API
  never resumes. Contrast with S1's behavior for the same logical event → inconsistency.
- **S3 (cloud)** `saveCloudDesktopSession(href, destCloudName, …)` L3425–3426 stores
  `cloudHref` = the **.docx object's href** but `cloudFileName` = the not-yet-uploaded
  `book.chronicle` name. Restore path L3578–3596: `href = session.cloudHref ||
  session.cloudFileName` (L3592) → downloads **DOCX bytes** but `filename`/`storedPath` =
  `session.cloudFileName` = `*.chronicle` → dispatch at L3286–3288 keys off the extension
  → `parseChronicleProject(buffer)` receives a DOCX zip → expect failure toast +
  `clearDesktopSession()` (outer catch L3617–3622) or misparse. **Verify what
  `parseChronicleProject` does with a non-project zip** (read its error handling) and
  record the exact user-visible outcome. Also read `saveProject`'s cloud branch
  (~L3990–4060, `uploadFile` ~L4006) and record whether a cloud Save rewrites the desktop
  session with the new `.chronicle` name/href (would partially mitigate S3).
- **S4** Dirty-setter inconsistency: guarded `setIsDirty` (L1084–1092: ignores dirty during
  save cooldown, invalidates presence cache) used at L1990 vs raw `setIsDirtyState` at
  L2202/L3440. Classify severity (likely Minor).
- **S5** Adjacent (note only, out of docx scope): EPUB branch also saves
  `saveDesktopSession(filePath, …)` with the `.epub` path at L2271; markdown shares the
  docx branch (L2158) so it inherits S1.

### Step 3 — Entry-point coverage matrix (the core deliverable)

For each surface below, verify: (a) how `.docx` is accepted (filter/`accept`/extension
check, with `file:line`), (b) which context function is invoked, (c) which parse call site
it reaches, (d) any gap. Use these greps to make sure no surface was missed:

```
rg -n "accept=" src/
rg -n "loadAnyFile|openLocalDocument\(|loadFromCloud\(" src/ --glob '!context/**'
rg -n "\.docx" src/ src-tauri/
rg -n "handleDrop|onDrop|dataTransfer" src/
```

Surfaces to audit (all pre-verified by the planner; re-verify line numbers):

| # | Surface | .docx acceptance evidence | Invoked fn |
|---|---|---|---|
| E1 | App.tsx window drag & drop | `src/App.tsx` L165–185; `.docx` check L179; `loadAnyFile(file)` L182 | loadAnyFile |
| E2 | App.tsx Ctrl/Cmd+O | L109–119: Tauri → `openLocalDocument()` L114; browser → hidden input click L116 | both |
| E3 | App.tsx hidden global file input | `accept=".chronicle,…,.docx"` L207; `handleFileSelect` L187–194 → `loadAnyFile` L191 | loadAnyFile |
| E4 | WelcomeScreen | open btn L30–35 (Tauri → `openLocalDocument()` L31); input `accept` incl `.docx` L73 → `handleFileChange` L37–42 → `loadAnyFile` L40; drop zone `handleDrop` L44–61 (`.docx` L56 → `loadAnyFile` L58) | both |
| E5 | WelcomeModal | `handleFileChange` L71–77 → `loadAnyFile` L74; `handleOpenClick` L79–84+ (Tauri → `openLocalDocument()` L82); input `accept` incl `.docx` L105 | both |
| E6 | Header | `handleFileChange` L125–132 → `loadAnyFile` L129; `handleOpenClick` L134–140 (Tauri → `openLocalDocument()` L136); hidden input `accept` incl `.docx` **L344** (element L340–346) | both |
| E7 | LibraryView | open btn L131–137; input `accept` incl `.docx` L169 → `handleFileChange` L139–146 → `loadAnyFile` L142; library-item open `handleOpenBook` L76–123: local → `openLocalDocument(item.filePath)` L111, cloud → `loadFromCloud(href, filename, false, item.cloudFileName)` L107 | all three |
| E8 | CloudFileBrowserModal | manuscript rows gated by `isManuscript` (~L571–586); `handleOpenFile` L124–127 → `loadFromCloud(file.href, file.name, false, file.relativePath)`; upload input `accept` L266 is **upload-to-cloud, NOT import** — document the distinction | loadFromCloud |
| E9 | Tauri native picker | `src-tauri/src/lib.rs` `pick_file_to_open` L4–16: filter string incl `*.docx` L7, dedicated "Word Documents (*.docx)" L10, "All Files" L12; invoked via `pickFileToOpen()` `src/services/native/tauriFs.ts` L9–12; called from `openLocalDocument` L2073–2079 | openLocalDocument |
| E10 | Desktop session restore (post-import) | `restorePreviousSession` L3560–3631; local L3599–3616; cloud L3578–3596; init guard that skips sample book when a session exists L1639–1645 | openLocalDocument / loadFromCloud |

Also verify support plumbing:
- `src/services/cloud/webdavClient.ts` L335–344: `.docx` classification (`isDocx` L344);
  confirm `isManuscript` (built just after L344, read to ~L360) includes `isDocx` —
  otherwise E8 rows for .docx are dead. Cross-check `src/types/cloud.ts` L17 comment.
- `src/services/library/libraryStorage.ts` L16: `fileType` union includes `'docx'`;
  `LibraryView` renders `item.fileType.toUpperCase()` (L423, L444).
- Edge case: "All Files" picker (E9, lib.rs L12) allows selecting `.doc`/`.docm` →
  `isDocxFile` false, `isMarkdownFile` false → falls into the EPUB `else` branch
  (openLocalDocument L2228–2229 `parseEpub`) → must end in the catch at L2283–2294 with
  `Failed to open file: …`. Verify and record (expectation: acceptable, surfaced).

### Step 4 — Parser dispatch symmetry check

Confirm all three sites use the identical `isDocx ? parseDocxToBook : parseMarkdownToBook`
shape and identical `extRe` (`/\.docx$/i` vs `/\.(md|markdown|mdown|mkd)$/i` — verified at
L1955, L2166, L3371). Record any divergence (e.g. a site that checks the full name vs the
basename, or `File` vs `string` overload of `isDocxFile` L73–76).

### Step 5 — Read-only guarantee (original DOCX must never be overwritten)

Trace and cite every write that can occur in/after an import session:
1. Session `localFilePath` is **always** the `.chronicle` path after docx import:
   loadAnyFile L1956→L1982–1983; openLocalDocument L2167→L2194–2195. (Browser: `null`.)
2. `saveProject` L3798+: Tauri local branch L3866–3901 — `destinationPath =
   localFilePathRef.current` L3868; Save-As enforces `.chronicle` suffix L3877 and
   L3885–3887; single write `writeLocalBinaryFile(destinationPath, blob)` L3891; desktop
   session updated to `destinationPath` L3899; library re-recorded as `'chronicle'` L3900.
   ⇒ writes only `*.chronicle`. Confirm `writeLocalBinaryFile` is never called with a
   `.docx` path anywhere in the flow: `rg -n "writeLocalBinaryFile\(" src/`.
3. Cloud branch of `saveProject` (~L3990–4060): confirm upload name derives from the
   `.chronicle` name (`destCloudName`-style), never re-uploads over the `.docx` href;
   record what `uploadFile` (~L4006) receives.
4. Auto-save L4108–4127 → `saveProject(…, isAutoSave=true)`: after import,
   `destinationPath` is already set (the `.chronicle`), so auto-save **silently creates
   `<base>.chronicle` next to the original DOCX** (no prompt; returns early only when no
   path, L3872–3874). Original untouched. Record as behavior note (Info) — verify the
   auto-save default (`autoSaveEnabled ?? isTauri()` L483–485) and that the WYSIWYG flush
   (L3828–3856) cannot write to disk.
5. Nothing in docxImporter writes to disk (browser-only APIs). Confirm by grep:
   `rg -n "writeFile|save_file|fs::" src/services/epub/docxImporter.ts src-tauri/src/lib.rs`
   (lib.rs `pick_file_to_save` is Save-As only).

### Step 6 — Notification & error-surface check

Verify the exact strings and that every failure mode reaches a toast:
- success: `Imported DOCX "…" (N chapters)! Ready to edit and save as .chronicle`
  (L2004–2009 browser, L2220–2227 Tauri, L3448–3452+ cloud) — grammar/consistency across
  sites; `isRestore` variants say `Resumed "…"` (L2216–2219, L3443–3446).
- failure: `Failed to open file: ${err?.message || 'Unknown error'}` at L2056 (loadAnyFile
  catch), L2291 (openLocalDocument catch), and loadFromCloud's catch (locate ~L3455–3540;
  record). Confirm the three parser throws (Step 1) propagate to these catches (no inner
  try/catch swallowing in the branches).
- restore failures clear the session and reopen the welcome modal (L2285–2290, L3604–3612,
  L3617–3622) — record.

### Step 7 — Robustness checklist (docx-specific, flow-level only)

Classify (severity + rationale; do **not** fix):
- `isDocxFile` L73–76 is extension-only: no MIME sniff; `File.name` vs string overload;
  `.DOCX` case handled (lowercase compare); `.doc`/`.docm` rejected → which branch do they
  fall into per entry point (E9 All-Files → EPUB branch → error toast; drag&drop/file
  inputs → silently ignored by the extension allow-lists at App L172–180, WelcomeScreen
  L49–57 — note: silent drop of unsupported files is by design but record it).
- Duplicate-open guards: `openLocalDocument` existing-session switch L2086–2093;
  `loadFromCloud` dedup L3229–3237 and per-branch dedup L3385–3398 — do they behave for
  docx the same as other types? (Yes expected; confirm.)
- `originalFileName` set to `*.chronicle` (docxImporter ~L1278) — sanity: downstream save
  uses `localFilePathRef`, not `originalFileName` (confirm via Step 5 trace).

### Step 8 — Cross-site consistency adjudication

For each suspect S1–S5 (Step 2), decide: **CONFIRMED (severity)** / **NOT AN ISSUE (why)** /
**CANNOT DETERMINE (what's missing)**. Severity per §7. Include the concrete user-scenario
walkthroughs for S1/S2/S3 (import → save → restart; import → restart) citing the exact
lines that produce the outcome.

### Step 9 — OPTIONAL dynamic probe (best-effort; never blocks the audit)

Only if network allows; everything happens in
`C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\` (NEVER inside the repo):
1. `npm init -y; npm i jsdom jszip rolldown` — if this fails (offline), record
   "dynamic probe skipped: no network" and continue; the audit is valid without it.
2. Build a synthetic minimal `.docx` with jszip (`[Content_Types].xml`,
   `word/document.xml` with `<w:body><w:p><w:r><w:t>Hello</w:t></w:r></w:p>…`).
3. Shim `DOMParser` from jsdom and stub `URL.createObjectURL/revokeObjectURL`; bundle a
   harness importing `parseDocxToBook` from `C:\Projects\Chronicle\src\services\epub\docxImporter.ts`
   using the repo's `rolldown` (present in node_modules) or `npx rolldown` from scratch.
4. Assert: resolves with ≥1 chapter; `originalFileName` ends with `.chronicle`; feeding
   garbage bytes rejects with one of the three Step-1 messages.
Record commands + outputs in Notes. Clearly label this section OPTIONAL; PASS/FAIL does
not depend on it.

---

## 4. Grep/command reference (copy-paste)

```
rg -n "parseDocxToBook|isDocxFile|isMarkdownFile" src/
rg -n "accept=" src/
rg -n "loadAnyFile|openLocalDocument\(|loadFromCloud\(" src/ --glob '!context/**'
rg -n "saveDesktopSession|saveCloudDesktopSession|getDesktopSession|clearDesktopSession" src/
rg -n "writeLocalBinaryFile\(|uploadFile\(" src/context/EpubContext.tsx
rg -n "\.docx|\.chronicle" src-tauri/src/lib.rs
rg -n "isManuscript" src/services/cloud/webdavClient.ts src/types/cloud.ts
```
(PowerShell fallback if `rg` missing: `Select-String -Path src\**\*.tsx -Pattern "..." -Recurse`
or `findstr /s /n "parseDocxToBook" src\*.*`.)

## 5. Files to read (primary evidence set)

- `src/context/EpubContext.tsx` — L61, L399–406, L467, L714–767, L1084–1092, L1438–1460,
  L1639–1645, L1887–2062, L2064–2297, L3217–3547, L3560–3631, L3798–3912, L3990–4060,
  L4108–4127, L5429–5435
- `src/services/epub/docxImporter.ts` — L53–76, L973–1290
- `src/services/epub/markdownImporter.ts` — L38
- `src/services/native/desktopSession.ts` — L8–35, L61, ~L92
- `src/services/native/tauriFs.ts` — L9–12, readLocalBinaryFile (~L195; verify)
- `src/services/cloud/webdavClient.ts` — L335–360
- `src/services/library/libraryStorage.ts` — L16
- `src/types/cloud.ts` — L17
- `src/App.tsx` — L109–119, L145–209
- `src/components/Welcome/WelcomeScreen.tsx` — L30–73; `WelcomeModal.tsx` — L71–105
- `src/components/Header.tsx` — L125–140, L340–346
- `src/components/Library/LibraryView.tsx` — L76–146, L165–171, L423, L444
- `src/components/Cloud/CloudFileBrowserModal.tsx` — L124–127, L262–268, ~L571–586
- `src-tauri/src/lib.rs` — L4–16

## 6. Method notes

- Static reading + targeted greps only; no builds required (type-check/build would touch
  the repo toolchain — skip; the audit is about wiring, not compilation).
- Every finding must be reproducible by a reader via the cited `file:line` or a command.
- Do not run the Tauri app; Windows dialog/IPC behavior is assessed from code only.

## 7. Verdict rubric

**Severity levels**
- **Critical** — DOCX import broken at an entry point (file never reaches
  `parseDocxToBook`), or the original `.docx` can be overwritten/destroyed, or silent
  data loss of a saved `.chronicle`.
- **Major** — End-to-end import works, but user-visible incorrect behavior: resume/restore
  shows stale content or hides saved work, wrong/missing notification, session wired with
  wrong save target, error not surfaced.
- **Minor** — Internal inconsistency with no clear user impact (e.g. guarded vs raw dirty
  setter), edge-case handling gaps, cosmetic divergence.
- **Info** — Behavior worth documenting (e.g. auto-save silently creating the
  `.chronicle` sidecar), by-design choices.

**Overall verdict**
- **PASS** — All E1–E10 route `.docx` correctly; all three call sites match the expected
  wiring table (dirty=true, `.chronicle` target, notification, library `'docx'`, errors
  surfaced); read-only guarantee holds; zero Critical/Major findings.
- **PASS-WITH-CONCERNS** — Import works end-to-end from every entry point and the original
  DOCX is safe, but ≥1 Major exists that is confined to the resume/restore path (does not
  corrupt or block the initial import), plus Minors/Infos. List each concern with severity.
- **FAIL** — Any Critical; or any entry point that accepts/offers `.docx` but never reaches
  `parseDocxToBook`; or the read-only guarantee is violated.

Per-entry-point verdicts (E1–E10) are mandatory in the report: `YES / PARTIAL / NO` +
one-line justification each.

## 8. Required report structure

File: `C:\Projects\Chronicle\.pipeline\reports\docx-import-flow.md` (create `.pipeline\reports\`
if absent). Exact sections, in order:

1. **Scope** — finding id `docx-import-flow`, commit audited, files in scope (findings.json
   list), explicit statement of what is OUT of scope (split strategies, content fidelity,
   metadata assembly, error-robustness deep-dive — other findings).
2. **Method** — baseline (HEAD sha, `git status` output), tools/commands used, whether the
   optional dynamic probe ran, any line-number drift from this plan.
3. **Findings table** — one row per issue: `ID | Severity | Title | file:line evidence |
   one-line impact`.
4. **Entry-point coverage matrix** — rows E1–E10 with columns: surface | accepts .docx?
   (file:line) | context fn invoked | parse site reached | verdict YES/PARTIAL/NO | notes.
5. **Session-wiring trace** — the three-column table from Step 2, completed with verified
   line numbers, plus verdict per attribute (matches expected wiring: yes/no).
6. **Issues found** — each suspect S1–S5 (plus anything new) adjudicated per Step 8 with
   severity + `file:line` evidence + user-scenario walkthrough.
7. **Verdict** — overall PASS / PASS-WITH-CONCERNS / FAIL per §7 rubric, with the deciding
   factors named; plus the "does DOCX import work end-to-end from each entry point" answer
   summarizing E1–E10.
8. **Notes** — dynamic-probe results (if any), uncertainties, follow-up suggestions for
   other findings (e.g. hand S3 to the cloud-restore owner), and the mandatory closing
   statement: "No application source code was modified during this audit."

## 9. Restatement of constraints

- **NO CODE CHANGES.** Do not edit `src/**`, `src-tauri/**`, `package.json`, or any config.
- Writable paths: `C:\Projects\Chronicle\.pipeline\reports\docx-import-flow.md` and
  `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\` only.
- Finish with `git status --porcelain` recorded in the report; the only expected new entry
  is the report file itself (under `.pipeline\`).