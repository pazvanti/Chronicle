# Chronicle DOCX Import — Consolidated Verification Report

- **Engagement:** Verify that the application imports `.docx` files and automatically parses and splits them into chapters, and document every defect found. **No application code was changed** — this report and the five per-finding audits are the only deliverables.
- **Repo:** `C:\Projects\Chronicle` @ `fd1de43` ("DocX Import", 2026-12-13), clean tree before and after.
- **Date:** 2026-12-15
- **Method:** 3-phase pipeline (analyze → deep-planner → plan-implementer). Five independent audits, each combining a line-anchored static trace against the source with **dynamic probes executed against the real importer** (bundled with the repo's own rolldown, run under Node 22 with jsdom installed in scratch dirs outside the repo): 9/9 flow probes, 41+9+4 splitting scenarios, 52-row fidelity matrix with 95-assertion probe, 28-assertion metadata probe, and 16 adversarial fixtures — **zero crashes, hangs, or unhandled rejections anywhere**.
- **Detailed evidence:** `.pipeline/reports/<finding>.md` (5 reports, ~186 KB total). Plans: `.pipeline/plans/<finding>.md`. State tracker: `.pipeline/findings.json` (all items `done`).

---

## 1. Core question and verdict

> "The application should import DOCX files and automatically parse and split it into chapters."

**Verdict: PARTIALLY MET.**

- ✅ **Import works.** `.docx` files are detected, unzipped, and parsed at all three user-facing entry points (file picker, drag-drop/open-local, cloud open). The original `.docx` is never modified. All 16 adversarial fixtures (garbage bytes, OLE-renamed files, missing parts, malformed XML, empty docs, 95-chapter scale test) produced either a correct book or a caught error with a user-visible notification — never a crash or a silent empty book.
- ✅ **Automatic chapter splitting works** for the main shapes of real manuscripts: heading-styled documents (Strategy A), heuristic English headings (Strategy B), page-break documents (Strategy C grouping), and single-chapter fallback (Strategy D) were all exercised end-to-end; **no scenario lost content**, ids/hrefs/TOC stayed consistent, and output XHTML is well-formed (8/8 files parsed cleanly).
- ❌ **But one Critical flow defect** destroys saved work on re-import (silent `.chronicle` sidecar overwrite, §4 C-1), **Strategy C fails its acceptance condition** (chapter titles duplicated into the visible body), and the split heuristics are **English-centric** — non-English manuscripts silently fall through to a single chapter.
- ⚠️ 21 further Major issues (silent content drops, security passthrough, resource leak, metadata/language errors) and ~26 Minor issues are catalogued in §5.

| # | Finding | Verdict | Critical | Major | Minor | Report |
|---|---|---|---|---|---|---|
| 1 | `docx-import-flow` — entry points & session wiring | **FAIL** | 1 | 2 | 2 | `.pipeline/reports/docx-import-flow.md` |
| 2 | `chapter-splitting-strategies` — auto-split A/B/C/D | **PARTIALLY MET** (A/B/D pass w/ concerns, **C FAIL**, D pass) | 0 | 4 | 4 | `.pipeline/reports/chapter-splitting-strategies.md` |
| 3 | `docx-content-fidelity` — 52-feature conversion matrix | PASS-WITH-CONCERNS (32 PASS / 15 CONCERN / 5 FAIL) | 0 | 11 | 9 | `.pipeline/reports/docx-content-fidelity.md` |
| 4 | `metadata-and-book-structure` — metadata/TOC/manifest/spine | PASS-WITH-CONCERNS | 0 | 1 | 7 | `.pipeline/reports/metadata-and-book-structure.md` |
| 5 | `error-handling-and-robustness` — adversarial fixtures | PASS-WITH-CONCERNS | 0 | 4 | 4 | `.pipeline/reports/error-handling-and-robustness.md` |
| | **Total** | | **1** | **22** | **26** | plus INFO-level notes |

---

## 2. How DOCX import works (verified architecture)

All line anchors re-verified at `fd1de43` during the audits.

**Detection & dispatch.** `isDocxFile` (`src/services/epub/docxImporter.ts:73–76`, extension-only, case-insensitive — uppercase `.DOCX` works). `EpubContext.tsx` dispatches on it at three call sites: `loadAnyFile` (L1953), `openLocalDocument` (L2161), `loadFromCloud` (L3366). Markdown shares the same branches (so flow findings S1a/S1b inherit to `.md` imports).

**Parsing.** `parseDocxToBook` (docxImporter.ts:973–1290) uses JSZip + DOMParser over the OPC package: `word/document.xml`, `styles.xml` (heading-style map), `numbering.xml` (list map), `word/_rels/document.xml.rels` (images/external links), `docProps/core.xml` (title/creator/language). Runs are converted through `parseRun`/paragraph handling (L491–531 handles `r` + `hyperlink` children only); tables via a `w:tc`-scoped parser (L623, paragraphs only); images extracted into `Images/` assets with MIME from extension (fallback `image/png`, L1016).

**Auto-splitting.** `splitDocxBlocksIntoChapters` (L733–967) chooses one of four strategies (selection L779–823):

| Strategy | Trigger | Behavior | Audit verdict |
|---|---|---|---|
| **A** heading styles (L835–868) | styled Heading 1–6 paragraphs present | splits at lowest heading level present; boundary headings promoted | PASS-WITH-CONCERNS |
| **B** heuristics (L870–918) | `CHAPTER_HEADING_PATTERN` (L65): English keywords + digit/roman numerals | regex-split on standalone keyword/number lines | PASS-WITH-CONCERNS |
| **C** page breaks (L920–953) | `<w:br w:type="page"/>` present | groups blocks between page breaks; title from first block | **FAIL** (title duplication, F4) |
| **D** fallback (L955–967) | nothing else | deterministic single chapter | PASS |

**Book assembly.** Chapters → unique ids/hrefs, nav.xhtml + toc.ncx + OPF + mimetype container, shared CSS from `markdownImporter.getDefaultMarkdownStyles` (L516+), `EpubBook` wrapped per-chapter via `htmlUtils.wrapInXhtml` (L777–881) — which places `section.title` **only** in `<head><title>` (L795–798), i.e. a title that remains in the body is duplicated for the user. Metadata assembly L1066–1099; images L998–1044.

**Session wiring.** Import marks the book dirty (`EpubContext.tsx:2202`), a deterministic `<base>.chronicle` sidecar path is derived (`:2166–2167` / `:1955–1956`), auto-save (default-on, ≤60 s timer, `:4107–4127`) then writes the sidecar unconditionally (`:3891`), and the desktop/cloud session is persisted for resume (`:2206`, `:1993–1995`, `:3425–3427`).

---

## 3. Verified working (what the user gets today)

1. **Happy-path import → chapters → editing → save** works end-to-end for heading-styled, heuristic-English, and page-break manuscripts; dynamic probes produced correct chapter counts, TOC entries, and word counts.
2. **Content fidelity for core novel constructs: PASS.** Bold/italic/underline/strike/sup/sub, hyperlinks, tabs/line/page breaks, alignment, headings, bullets, ordered lists (with numbering.xml present), simple tables, inline images (drawing + VML + alt text), scene-break `---`, and HTML escaping all convert faithfully; **all 8 generated XHTML files are well-formed** — no construct in the 52-row matrix ever corrupted or malformed output; every FAIL row is a *drop*, never breakage.
3. **Structure integrity: PASS.** Unique chapter ids/hrefs, complete manifest, toc+spine consistency, CSS linked from every chapter, valid `urn:uuid` identifiers, deterministic byte-identical re-runs, no id collisions even at 95 chapters (63 ms parse — no scale escalation).
4. **Failure UX: PASS.** Every thrown failure reaches one of the three call sites' catch blocks → user-visible toast + loading-state reset in `finally`; DOM `parsererror` is detected at all five parse sites; no state mutation occurs before parsing resolves; garbage/OLE/malformed inputs never crash the app.
5. **Read-only guarantee: HOLDS.** The original `.docx` on disk is never written to in any audited path.

---

## 4. Critical defect (blocking)

### C-1 · Re-importing a `.docx` over an existing saved `.chronicle` silently destroys the saved edits — **Critical** · flow audit S1b

- **Mechanism:** the sidecar path is deterministic (`EpubContext.tsx:2166–2167`, `:1955–1956`). Import sets `dirty=true` (`:2202`), the dedup guard never matches because it keys on `localFilePath` = the `.chronicle` path (`:2087`, `:1893`), neither branch checks whether the sidecar already exists, and auto-save (default-on) unconditionally overwrites it within ≤60 s (`:4107–4127` → `:3891`). No dialog appears because `destinationPath` is already set (`:3871`).
- **Impact:** a user who edits a book, saves, then deliberately re-imports the original `.docx` (e.g. to "refresh" it) loses **all saved edits silently and irreversibly**, with the normal success toast giving no hint.
- **Inherits to markdown imports** (same branch at `:2158`).
- Evidence: `.pipeline/reports/docx-import-flow.md` §S1.

---

## 5. Major defects (ranked)

Ranked by user impact; file:line evidence in the per-finding reports.

| # | Issue | Where | Audit |
|---|---|---|---|
| M-1 | **Strategy C duplicates chapter titles into the body** — title heuristic keeps the first block in the XHTML body while also using it as the chapter title ⇒ every page-break chapter shows its title twice, user-visible | docxImporter.ts:941–950 (confirmed T2-c) | splitting F4 → **C: FAIL** |
| M-2 | **Spurious `Introduction` chapter** — any pre-heading content (preface, epigraph) is flushed as a chapter titled "Introduction" the author never wrote | docxImporter.ts:845 (A), :899 (B) | splitting F1 |
| M-3 | **Strategy B over-splits mid-prose** — a bare keyword line anywhere ("Dedication", "Prologue") forces a chapter break and titles preceding content "Introduction" | docxImporter.ts:715 | splitting F2 |
| M-4 | **Number words are English-only** (`one…twenty` capped) — `Kapitel Ein`, `Chapitre un` documents never split; silently degrade to a single chapter via C/D | docxImporter.ts:66–67 | splitting F3 |
| M-5 | **Cloud restore of a DOCX-imported book always fails** — session stores href=`.docx` with name=`*.chronicle`; restore feeds DOCX bytes to `parseChronicleProject`, which throws "missing project.json"; error toast + session cleared on every restart until a cloud Save repairs it | EpubContext.tsx:3425–3427, :3592–3593; projectFormat.ts:238 | flow S3 |
| M-6 | **Desktop session pinned to the original `.docx` path** after `openLocalDocument` import (inconsistent with `loadAnyFile`'s `chroniclePath`) — restart without an intervening save re-imports the **stale original** with a misleading "Resumed" toast | EpubContext.tsx:2206 vs :1993–1995, :2194–2195 | flow S1a |
| M-7 | **Tracked changes silently dropped** — paragraph loop handles only `r`/`hyperlink`; runs inside `w:ins`/`w:del` are lost (probe: `INSERTED TEXT` absent) | docxImporter.ts:491–531 | fidelity #1, row 46 FAIL |
| M-8 | **Field results dropped** — `w:fldSimple` cached text and `instrText` lost in-body (page numbers/TOC fields) | docxImporter.ts:491–531 (same root cause as M-7) | fidelity #5, row 47 FAIL |
| M-9 | **Nested tables dropped** — only `p` children of `w:tc` are parsed; nested `w:tbl` never seen (`INNER SECRET` absent) | docxImporter.ts:623–624 | fidelity #2, row 28 FAIL |
| M-10 | **Textbox content dropped** — no `w:txbxContent` handling anywhere | docxImporter.ts (absent) | fidelity #3, row 43 FAIL |
| M-11 | **Images inside `mc:AlternateContent` dropped** — only direct run children named `drawing`/`pict` are matched | docxImporter.ts:409 | fidelity #4, row 34 FAIL |
| M-12 | **`javascript:` hrefs pass through unvalidated** into editor/reader links — probe emitted `<a href="javascript:alert(1)">`; URL is escaped but the scheme is never filtered (**security**) | docxImporter.ts:526 | fidelity #12, row 52 |
| M-13 | **Merged cells flattened** — no `gridSpan`/`vMerge` handling; columns shift | docxImporter.ts (absent) | fidelity #6 |
| M-14 | **Nested lists flattened** — `listLevel` computed (L479) and returned (L590) but never read by grouping (L689–700 groups on `listType` only) | docxImporter.ts:479, :689–700 | fidelity #9 |
| M-15 | **Missing/unknown numId ⇒ all lists become `<ul>`** — a docx without numbering.xml renders every numbered list as bullets | docxImporter.ts:478 (`\|\| 'ul'`) | fidelity #8 |
| M-16 | **EMF/WMF images mislabeled `image/png`** — `MIME_BY_EXT` lacks emf/wmf keys | docxImporter.ts:53–63, :1016 | fidelity #7 |
| M-17 | **Footnote/endnote apparatus dropped** — footnotes.xml never opened; reference marks dropped (graded PWC: confined to a separate part, rare in novels; escalate for academic/legal use cases) | docxImporter.ts (absent) | fidelity #10 |
| M-18 | **Language hardcoded `'en'`** despite `dc:language` in core.xml — wrong language claim on all surfaces (probe: ro→en) | docxImporter.ts:1097 | metadata #1 |
| M-19 | **Silent STORE-entry corruption accepted** — jszip's CRC check is off by default; corrupt-but-decompressible entries pass with no integrity check (deviation from static prediction, found by dynamic probe) | docxImporter.ts (JSZip call) | robustness 8.1 |
| M-20 | **Raw jszip/pako internal error text shown to users**, including a docs URL | call-site catch templates | robustness 8.2 |
| M-21 | **Blob URLs never revoked** — 1 `createObjectURL` site (docxImporter.ts:1026), 0 revokes; measured leak, including the failure path orphaning them | docxImporter.ts:1026 | robustness 8.3 |
| M-22 | **Silent content drops masked by the success toast** — M-7…M-11/M-17 drops complete with a "imported successfully" notification | cross-cutting | robustness 8.4 |

---

## 6. Minor defects (catalogued)

- **Flow:** S2 — `loadAnyFile` persists a session pointing at a `.chronicle` that doesn't exist yet (resume degrades to welcome modal if restarted before first save). S4 — raw `setIsDirtyState(true)` bypasses the guarded wrapper at two of three sites (internal inconsistency only). *(S5/Info: EPUB branch saves under the source path with `dirty=false` — no clobber risk.)*
- **Splitting:** F5 — Strategy B flattens boundary formatting to plain `<h1>` (L904). F6 — `[ivxlcdm]+` over-match: `Chapter MID` splits (L66). F7 — punctuation/length gates cause false negatives (`Chapter 1, Reprise`, `Chapter 1!` don't split). F8 — Strategy C generic `Chapter N` renumbering replaces authorial first-line titles (L942).
- **Fidelity (9):** broken image rels silently dropped with no placeholder (L415–423, L1009–1010); spacing/indents/captions dropped (cosmetic — app CSS restyles paragraphs); shared CSS stray fragment destroys the `hr` rule (markdownImporter.ts:589–590 — CSSOM-proven 16→17 rules, scene-break `<hr>` unstyled in strict parsers); list start-value/lvlOverride ignored; unreferenced image rels still extracted (bloat); plus remaining minor items #15–#18 in the fidelity report.
- **Metadata (7):** identifier random per import (re-import = new identity) + shared `chronicle-default-book` fallback UUID; core.xml ISBN/publisher/rights/contributor/modified silently discarded; the CSS stray fragment bundled verbatim as `OEBPS/Styles/style.css` (braces 17/18 — parser-tolerated, C11 FAIL); no cover detection (library/export show no cover art); orphan/unreferenced images bundled; flat level-1 TOC ignores `<h2>`; alt text read only from `wp:docPr` (`pic:cNvPr` descr → `alt=""`).
- **Robustness (4):** drag-drop of unsupported extensions silently ignored; extension-only detection quirks; whitespace-only documents bypass the Strategy-D placeholder (whitespace text is truthy at L957); post-parse side-effect failures would be misreported as open failures.
- **INFO highlights:** xmlns-duplication warnings proven to be a jsdom/w3c-xmlserializer artifact, not production; some `Chapter N` regex branches unreachable due to earlier alternation; no `strong`/`em` CSS rules (UA defaults apply); namespace-agnostic core.xml lookup.

---

## 7. Answers to the verification questions

**Q1 — Does the app import DOCX files?** Yes, at all three entry points, with detection, parsing, asset extraction, and error notification all functioning; adversarial inputs fail safely. The original file is never mutated.

**Q2 — Does it automatically parse and split into chapters?** Yes — four strategies select automatically and produce correctly structured, lossless chapter sets in every scenario tested. Caveats: Strategy C's titles are duplicated into the visible body (its acceptance FAIL), pre-heading content gets a spurious "Introduction", bare keywords over-split, and non-English number-word headings never split.

**Q3 — Is content converted faithfully?** For core manuscript constructs, yes (32/52 clean PASS, 15/52 PASS-with-concerns, 0 corruption). Rare-in-novels constructs are silently dropped: tracked changes, fields, nested tables, textboxes, AlternateContent images, footnotes. Merged cells and nested lists flatten. One security item (`javascript:` href passthrough) needs fixing regardless of fidelity priorities.

**Q4 — Is the book structure coherent?** Yes: unique ids/hrefs, complete manifest, toc+spine consistency, CSS linked everywhere, valid identifiers, downstream `.chronicle` round-trip / EPUB export / library / UI all function. Concerns: language always claims `'en'`, identifier churns per import, no cover, flat TOC.

**Q5 — Do failures surface properly?** Yes: every failure is caught at the call site, notified, and state is reset; parsererror is detected at all five parse sites. Concerns are quality-level: raw jszip error text, no CRC integrity check, blob-URL leak, and success toasts masking silent content drops.

---

## 8. Suggested remediation priority (recommendations only — no code changed)

1. **C-1 (Critical):** before importing, check whether `<base>.chronicle` exists and differs from the source; prompt (or at minimum warn) before auto-save can overwrite it. Applies to markdown too.
2. **M-1/M-2/M-3 (splitting):** remove the first block from the body when it becomes a Strategy-C title; drop the spurious `Introduction` synthesis (use untitled/frontmatter); require boundary context (preceding break or style) for Strategy-B keyword splits.
3. **M-12 (security):** filter link schemes to `http(s)`/`mailto`/relative at docxImporter.ts:526.
4. **M-5/M-6 (session wiring):** persist the `.chronicle` target consistently and store href/name pairs that restore correctly for cloud DOCX imports.
5. **M-7+M-8 (one shared fix):** extend the L491–531 paragraph loop to recurse into `w:ins` and `w:fldSimple` (and skip `w:del`).
6. **M-18/M-4:** read `dc:language` and add non-English number words/keywords to the split heuristics.
7. Then: M-13–M-17 (tables/lists/media/footnotes), M-19–M-22 (integrity/errors/leaks), and the Minor backlog.

---

## 9. Appendix — artifacts and compliance

- **Reports:** `.pipeline/reports/{docx-import-flow, chapter-splitting-strategies, docx-content-fidelity, metadata-and-book-structure, error-handling-and-robustness}.md`
- **Plans:** `.pipeline/plans/<finding>.md` (5) · **State:** `.pipeline/findings.json` (5/5 `done` with verdicts)
- **Probe tooling:** confined to scratch dirs outside the repo (`%TEMP%\opencode\docx-audit\{flow,splitting,fidelity,metadata,robustness}\`); every regex/literal used by probes was extracted from source bytes, never retyped.
- **Compliance:** `git status --porcelain` at the end of every audit shows only untracked `.opencode/` and `.pipeline/`; HEAD remains `fd1de43`; zero application files modified across the entire engagement. `npx tsc -b` exits 0.