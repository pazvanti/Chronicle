# Audit Report — metadata-and-book-structure (DOCX import)

**Finding:** "Book metadata, TOC/manifest/spine, and XHTML assembly" (DOCX import)
**Commit audited:** `fd1de4388318c9a9345fff5f7f6c447241208405` ("DocX Import"), working tree clean at start (only untracked `.opencode/`, `.pipeline/`).
**Engagement:** READ-ONLY audit. No application source, test, or config file was modified (final `git status --porcelain` shows only `?? .opencode/` and `?? .pipeline/`). All probe tooling lived in `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\metadata\`.

## Scope

Files/ranges audited (primary: `src/services/epub/docxImporter.ts`, whole file):

- `src/services/epub/docxImporter.ts` — DocxMetadata (L14-20), parseCoreProperties (L154-189), findDescendants (L113-127), image import loop (L998-1044), CSS asset (L1102-1121), title/author/identifier/language assembly (L1066-1099), chapter construction (L1140-1179), nav/ncx/OPF/container templates (L1181-1252), EpubBook assembly (L1255-1289), heading patterns (L65-68).
- `src/services/epub/htmlUtils.ts` — `wrapInXhtml` (L777-881, incl. self-validation L850-855 and regex fallback L861-880), `normalizeHtmlForEpub3` (L582+), `injectAssetUrls`/`restoreAssetUrls` (L176-180 et al.).
- `src/services/epub/markdownImporter.ts` — `getDefaultMarkdownStyles` (L516-624, stray fragment L584-590), markdown conversion regexes emitting `<strong>`/`<em>` (L162-171).
- `src/services/epub/epubExporter.ts` — `VALID_UUID_URN_RE` (L7), `deterministicUuidUrn` fallback (L41-56), identifier re-normalization on export (L106), cover handling (L139-145, L331-333), language surfaces (L187, L293, L345, L351, L475).
- `src/services/epub/projectFormat.ts` — `.chronicle` serialize/deserialize (L86-130, L203, L244-247, L334-389, L595-640).
- `src/services/epub/pathUtils.ts` — `resolvePath` semantics for C8.
- `src/types/project.ts` — `EpubMetadata` (L1-14), `EpubTocItem` (L31-38), `EpubBook` cover fields (L288-291), `folders` (L284).
- Consumers: `src/context/EpubContext.tsx` (session L1438-1502, library L714-767, import call sites L1950-2009/L2161/L3366), `src/components/Toc/TocManager.tsx` (children recursion L45-46, L64), `src/components/Metadata/MetadataEditor.tsx` (editable field set L10-22), `src/components/Export/PdfSetupModal.tsx` (L238-239), `src/components/Export/ShunnSetupModal.tsx` (L23), `src/services/library/libraryStorage.ts` (L165).

**Out of scope** (covered by sibling findings; not re-judged here): chapter-splitting algorithm internals, DOCX→HTML content fidelity (bold/italic/style mapping), and the docx-import UI flow — see `.pipeline/reports/docx-content-fidelity.md` and the `splitting`/`flow` findings.

## Method

1. **Static trace** (plan Phase 1) of every file/range above; each quoted regex, string literal, CSS fragment, and XML template line was **extracted programmatically from source at runtime** (Ground rule 1 honored): the probe dumps an "EXTRACTED LITERALS" section read directly from the source bytes (`probe-output.txt` L1-28), and `extract-ranges.mjs` dumped the cascade/OPF/type regions verbatim. Nothing in this report is retyped from memory.
2. **Dynamic probe** (plan Phase 5 — executed, not skipped). Harness in scratch `…\docx-audit\metadata\`: `entry.ts` re-exports the real repo modules; bundled with the repo's rolldown to `out\entry.mjs` (0 warnings); run on Node v22.23.3 with jsdom (imported read-only from sibling scratch `flow\node_modules`) + jszip (repo `node_modules`); `URL.createObjectURL` stubbed to `blob:stub-N`.
3. **Synthetic DOCX** built with jszip: 2 chapters split on `w:outlineLvl`-0 headings ("The Northern Gate", "The Southern Gate"), one `outlineLvl`-1 `<h2>` ("Inner Council") inside chapter 2, 3 image rels — (a) referenced image with alt **only** on `pic:cNvPr`, (b) orphan rel never referenced in the body, (c) referenced image with `wp:docPr descr` — plus `docProps/core.xml`: generic `dc:title` "Document", `dc:creator` "Ion Popescu", `dc:language` "ro", `dc:identifier` ISBN, `dcterms:created` 2024-03-15, `dcterms:modified` 2024-04-01.
4. **Checks:** A1-A9 (metadata behaviors), C1-C12 (plan Phase 2 structure checklist, run programmatically against the imported `EpubBook`), X1-X7 (cross-checks: splitter titles, alt paths, orphan import, structural XML well-formedness, CSS bytes, manifest mediaTypes, warning count). Final probe result: **28 pass / 1 fail — the single fail is C11's intentional expect-fail confirming the CSS defect** (plan C11 explicitly anticipates this).
5. **Repo verification:** `npx tsc -p tsconfig.app.json` → PASS (noEmit, read-only). `npm run lint` → 8 errors / 102 warnings, **all pre-existing** (3 parsing errors inside untracked `feedback-viewer/src-tauri/target/...` build artifacts; unused `_force`/`_` vars in `EpubContext.tsx` etc.). None are in the audited import-path files (`docxImporter.ts`, `htmlUtils.ts`, `epubExporter.ts`, `pathUtils.ts`). No test script exists in `package.json` (no test framework in repo).

## Metadata analysis

**DocxMetadata vs EpubMetadata gap.** `DocxMetadata` (docxImporter.ts:14-20, extracted) carries only `title?`, `creator?`, `description?`, `subjects?`, `pubdate?`. `parseCoreProperties` (L154-189) reads exactly `dc:title`, `dc:creator`, `dc:description`, `dc:subject` (split on `[,;]/`, L173-175), and `dcterms:created` (`^(\d{4}-\d{2}-\d{2})` prefix, L177). It never reads `dc:language`, `dc:publisher`, `dc:rights`, `dc:contributor`, `dc:identifier`, or `dcterms:modified`. The target `EpubMetadata` (project.ts:1-14) has 13 fields; the importer fills 8 from the document and synthesizes/empties the rest (language `'en'` L1097, publisher `''` L1263, rights `''` L1265, `modified` left unset). `docProps/app.xml` is never read (no metadata source beyond core.xml; `zip.file('docProps/core.xml')` is optional, L984-992; parse failure → `{}`).

**Title chain** (all literals extracted, docxImporter.ts:1066-1091):
filename → `baseFileName` = `fileName.replace(/\.docx$/i, '')` (L1067) → `cleanBaseTitle` (`[-_]+`→space, `\b\w`→uppercase, L1068-1071) → `isGenericCoreTitle` rejects core title matching `/^(?:document|word\s*document|untitled|manuscript)$/i` (L1075) or equal to the filename (L1076) → `provisionalTitle` (L1078-1079, also seeds the splitter) → splitter `detectedTitle` → final cascade (extracted):

```
1086:   const isGenericFileTitle = /^(?:document|untitled|manuscript)\d*$/i.test(cleanBaseTitle);
1087:   const title =
1088:     detectedTitle ||
1089:     (!isGenericCoreTitle ? coreMeta.title?.trim() : '') ||
1090:     (!isGenericFileTitle && cleanBaseTitle ? cleanBaseTitle : '') ||
1091:     (chapterSections[0]?.title || 'Untitled Manuscript');
```

Every branch yields a non-empty string. Probe **A7**: core `dc:title` "Document" rejected by L1075 → filename-derived "My Test Manuscript" used. ✔

**Author chain** (extracted L1093-1096): core creator accepted unless it matches `/^(?:user|author|admin)$/i` (L1094) → splitter `detectedAuthor` → literal `'Unknown Author'` (L1096). The placeholder flows into OPF `dc:creator` (L1233), the `.chronicle` lean item (projectFormat.ts:87), and the library. Probe **A8**: "Ion Popescu" accepted. ✔

**Identifier path.** L1099 (extracted): `const identifier = normalizeBookIdentifier();` — invoked **argument-less** → epubExporter.ts:41-56 (extracted): empty-trim branch returns `` `urn:uuid:${crypto.randomUUID()}` `` when available (L44-45), else `deterministicUuidUrn('chronicle-default-book')` (L47). Consequences, all probe-confirmed:
- **A1**: two imports of the same file produce **different** identifiers (random per import) — re-import mints a new book identity instead of matching the old one.
- **A2**: output matches `VALID_UUID_URN_RE` (epubExporter.ts:7, extracted: `/^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i`).
- **A3**: in an environment without `crypto.randomUUID`, **every** book gets the *same* UUID (shared seed `'chronicle-default-book'`) — cross-book collision in degraded environments.
- **A4**: document-supplied ISBN (`dc:identifier`) is silently discarded.

**Language.** Hardcoded `const language = 'en';` (L1097, extracted) — see Language assessment. Probe **A5**: fixture declares `dc:language` "ro"; every surface says "en".

**Dates.** `pubdate` = `coreMeta.pubdate || new Date().toISOString().split('T')[0]` (L1098, extracted; probe: 2024-03-15 from `dcterms:created`). OPF snapshot `dcterms:modified` = **import time** (extracted L1227: `const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');`, emitted L1236); the core.xml `dcterms:modified` (2024-04-01) is discarded (probe **A6**). `EpubMetadata.modified` (project.ts:13) is left unset; exporters regenerate timestamps (epubExporter.ts:292/353).

**Lookup risk.** `parseCoreProperties` finds DC fields via `findDescendants` localName matching (L113-127, used L162-165) — namespace-agnostic. A non-DC `title`/`creator` element (e.g. inside an embedded object) could be picked up. Not observed in the probe; recorded as a risk (Issue 11).

## Book-structure verification table

Probe = dynamic run of the real importer against the synthetic DOCX (results in `probe-output.txt`); code refs are static-trace evidence.

| # | Check | Result | Evidence |
|---|-------|--------|----------|
| C1 | Manifest ⇄ bytes | **PASS** | All 8 manifest items backed by `rawFiles` (probe dump: chapters/images/style/nav/ncx + `META-INF/container.xml` + OPF); container rootfile == `book.opfPath`. Producers: images L1023, style L1105, chapters L1178, nav L1202, ncx L1225, container L1187. |
| C2 | Manifest ⇄ hrefs | **PASS** | `fullPath == opfDir + href` for 8/8 items; no `..` or absolute hrefs. Templates L1017/L1109-1110/L1124-1125/L1143-1144 (extracted). |
| C3 | Folder convention | **PASS** | Extracted prefixes: chapter `` `Text/chapter${chapterNum}.xhtml` `` (L1143), image `` `Images/${imgCounter}_${safeName}` `` (L1017), css `'../Styles/style.css'` (L1147); all `fullPath`s under `OEBPS/` consistently. |
| C4 | Chapters ⇄ toc ⇄ spine | **PASS** | 2 chapters = 2 spine = 2 toc entries, 1:1 in order; every toc `href` resolves to a chapter manifest item and `chapterId` matches (L1157 spine, L1170-1176 toc). |
| C5 | Id uniqueness | **PASS** | All manifest/toc/asset ids unique; toc ids disjoint from manifest ids; asset ids mirror manifest ids by design (`img-*`/`style` are the same entities). |
| C6 | Id pattern | **PASS** | Derived (not assumed) pattern: manifest `^(chapter-\d+\|img-\d+\|style\|nav\|ncx)$`; toc `^toc-chapter-\d+$` = `toc-` + chapter id (templates L1019/L1142/L1171, extracted). |
| C7 | XHTML well-formedness | **PASS** | Both `originalXhtml`: XML decl + `<!DOCTYPE html>` + `xmlns`/`xmlns:epub` + `xml:lang`/`lang`; re-parse under jsdom XML parser with **no parsererror**; `<title>` non-empty; exactly one `<link ... href="../Styles/style.css">` (dump lines 94-125; contract htmlUtils.ts:777-881). |
| C8 | Relative links resolve | **PASS** | `../Styles/style.css` and every `<img src>` resolve via `resolvePath` to existing asset fullPaths; content imgs carry `blobUrl` + `data-original-src` (`injectAssetUrls` htmlUtils.ts:176-180; emission at docxImporter.ts:421, extracted). |
| C9 | Word counts | **PASS** | `wordCount == calculateWordCount(content)` recomputed: chapter-1=9, chapter-2=17 (counted on `content`, L1148). |
| C10 | Metadata validity | **PASS** | identifier matches extracted `VALID_UUID_URN_RE`; language/title/creator/pubdate non-empty; description string / subjects string[] well-typed. |
| C11 | CSS sanity | **FAIL** (confirmed defect) | `getDefaultMarkdownStyles()`: braces `{`=17 `}`=18, **imbalance −1** — stray fragment at markdownImporter.ts:589-590 (extracted: `  padding: 0;` / `}`, after the `pre code` rule closes at L588). Rule coverage: h1-h6 ✔, table ✔, img ✔; **no `strong`/`em` rules** (informational, Issue 9). Defective CSS bundled as-is (2019 bytes, probe X5). |
| C12 | TOC depth vs content | **PASS** (observation recorded) | Chapter 2 contains `<h2>Inner Council</h2>` (dump L120) but toc is flat level-1 with no `children` (probe C12); toc construction hardcodes `level: 1` (L1170-1176); `EpubTocItem.children` (project.ts:37) never populated. Recorded per plan as editor-fidelity observation, not automatically a defect (Issue 8). |

Cross-checks: **X1** splitter titled both chapters from H1s; **X2/X2b** alt extraction paths (Issue 5); **X3** orphan image imported (Issue 7); **X4** nav.xhtml/toc.ncx/container.xml/content.opf all well-formed XML, ncx `dtb:uid` == `dc:identifier`, manifest counts consistent; **X5** style asset: id `style`, `text/css`, bytes == CSS string, no blobUrl; **X6** chapter mediaTypes `application/xhtml+xml`, nav `properties="nav"`, ncx `application/x-dtbncx+xml`; **X7** 4 wrapInXhtml validation-fallback warnings = 2 imports × 2 chapters — proven jsdom serializer artifact (Issue 10).

## Downstream-consumer compatibility

**Field-gap table** (importer-omitted/empty field → consumer → impact):

| Field omitted/empty by importer | Consumer(s) | Impact |
|---|---|---|
| `coverImageUrl`/`coverManifestId`/`coverMediaType` never set (project.ts:288-290; zero assignments in docxImporter.ts:973-1289) | Library cover thumb (EpubContext.tsx:729-736); EPUB export cover (epubExporter.ts:139-145 manifest `cover-image` property, L331-333 `<meta name="cover">`) | Library entries for DOCX imports have **no cover art**; export degrades gracefully — both cover paths are conditional, no crash, no empty cover entry emitted. |
| `metadata.language` always `'en'` (L1097) | OPF `dc:language` (L1234) + `xml:lang` (L1229); chapters (L1147); nav (L1191); export (epubExporter.ts:187/293/345/351/475) | Actively false language claim on non-English books — Issue 1 (Major). |
| `metadata.publisher`/`rights` always `''` (extracted L1263/L1265) | PdfSetupModal.tsx:238-239 (`filter(Boolean).join(' • ')` → omits empty); ShunnSetupModal.tsx:23 (`book?.metadata.rights \|\| 'author@example.com'` → falls back); MetadataEditor (editable) | Degrades gracefully; user can fill both in the Metadata editor. |
| `dc:contributor`, document ISBN discarded (Issue 3) | EPUB export (no source to emit), library | Lost provenance; no crash. |
| `metadata.modified` unset (project.ts:13) | OPF `dcterms:modified` regenerated at import (L1227/1236) and export (epubExporter.ts:292/353) | Timestamps always fresh; core.xml modified lost (Issue 3). |
| toc `children` never populated (Issue 8) | TocManager.tsx:45-46/64 recurses into `children` **if present** | Flat items render correctly; nesting fidelity unavailable. |
| `assets[].blobUrl` (runtime-only) | `.chronicle` round-trip: projectFormat.ts:343 re-creates blobUrls on load; `injectAssetUrls` skips assets without blobUrl (htmlUtils.ts:176-180) | Inherently transient; consumers tolerate absence. No defect. |
| `folders` unset (`[]`, optional project.ts:284) | Folder UI | Imported books start with no folders. |
| `'Unknown Author'` placeholder (extracted L1096) | OPF `dc:creator` (L1233); library/lean item (projectFormat.ts:87 `book.metadata?.creator \|\| 'Unknown Author'`) | Placeholder displays in library/export when creator is missing/generic (minor UX). |

**.chronicle round-trip** (projectFormat.ts): chapters serialize `content` + `originalXhtml` (L115, L130 — both present from the importer); assets serialize by `id` + `data` (present for images L1035 and CSS L1113); `raw_files/` keeps structural XML/OPF/NCX (L203 write; L371-377 read; L389 rebuilds chapter files from chapters if absent); `metadata.json` persists the **whole** `EpubMetadata` (L103 write, L244-247 read); toc/manifest/spine/cover fields persisted (L595-640). Everything the importer sets survives the round-trip except transient `blobUrl` (re-derived at L343). OPF staleness is irrelevant: the snapshot OPF in rawFiles is fidelity data only; real export regenerates via epubExporter.ts.

**EPUB export** (epubExporter.ts): identifier re-normalized (L106) — the importer's random `urn:uuid` passes `VALID_UUID_URN_RE` unchanged; asset bytes from `data ?? rawFiles`; manifest/nav/cover conditionals all handle the importer's shape (verified statically + X4 structural consistency). No crash path found for any importer-emitted book shape.

**Library/session/UI**: session creation finds the `style` asset by `mediaType`∋css **and** `data` (importer provides both, L1107-1114) and `activeChapterId` from `chapters[0].id` ✔; word totals from per-chapter `wordCount` ✔ (C9); `libraryStorage.ts:165` stores only the lean `LibraryBookItem` (no full-book serialization risk); MetadataEditor's form (L10-22: title/creator/language/publisher/pubdate/rights/description/subjects + series fields) covers every importer default acceptably.

## Language assessment

1. **Single decision point:** docxImporter.ts:1097 — extracted `const language = 'en';`. No `dc:language` read (`DocxMetadata` has no language field, L14-20; `parseCoreProperties` L154-189 doesn't read it) and no language prompt at any import call site (EpubContext.tsx L1950-2009, L2161, L3366).
2. **Surface map:** chapter XHTML `xml:lang`/`lang` (L1147 → htmlUtils.ts:794/826-831; probe dump lines 96/111 show `xml:lang="en" lang="en"`), nav.xhtml (L1191), OPF `xml:lang` + `dc:language` (extracted L1229/L1234), EPUB export re-derivation (epubExporter.ts:187/293/345/351/475; extracted L293: `const lang = meta.language?.trim() || 'en';`).
3. **Impact:** the fixture declares Romanian (`dc:language` "ro") and probe **A5** confirms **all** surfaces say "en". The app itself is multilingual-aware — the splitter's extracted `CHAPTER_HEADING_PATTERN` (docxImporter.ts:65-66) includes `chapitre`, `capítulo`, `capitolul`, `kapitel` — yet every imported book is *declared* English. Consequences: e-reader hyphenation/font selection, EPUBCheck language correctness, accessibility (screen-reader pronunciation). No data loss, no crash.
4. **Severity: Major** per the rubric ("wrong `dc:language` claim" is explicitly listed under Major; `dc:language` is a normative EPUB 3 element and "en" is actively false for e.g. a Romanian manuscript).
5. **Cheap fix surface (documented only — NOT implemented, per read-only constraint):** add `language?: string` to `DocxMetadata` (L14-20), read `dc:language` in `parseCoreProperties` (alongside L167-177), and use `coreMeta.language || 'en'` at L1097.

## Issues

1. **Major — Language hardcoded to English.** `docxImporter.ts:1097` — extracted: `const language = 'en';`. *Expected:* honor `dc:language` from core.xml (fixture: "ro"). *Observed:* `metadata.language`, OPF `dc:language` (L1234), OPF `xml:lang` (L1229), chapter `xml:lang`/`lang` (L1147), nav (L1191), and EPUB export (epubExporter.ts:293/351) all "en" (probe A5). Spec-conformance + accessibility impact; see Language assessment.
2. **Minor — Book identifier random per import; shared fallback UUID.** `docxImporter.ts:1099` — extracted: `const identifier = normalizeBookIdentifier();` → epubExporter.ts:44-45 `` return `urn:uuid:${crypto.randomUUID()}`; ``. *Expected:* stable identity per document. *Observed:* two imports of the same file yield different `urn:uuid`s (probe A1: `…fcaf` vs `…6946`); in environments without `crypto.randomUUID`, epubExporter.ts:47 `return deterministicUuidUrn('chronicle-default-book');` gives **every** book the same identifier (probe A3) — cross-book collision risk in degraded environments. Output is always regex-valid (A2).
3. **Minor — Document-supplied metadata silently discarded.** `parseCoreProperties` (docxImporter.ts:154-189) reads only title/creator/description/subject/created. Never read: `dc:language`, `dc:publisher`, `dc:rights`, `dc:contributor`, `dc:identifier` (ISBN), `dcterms:modified`. *Observed:* ISBN absent from metadata (probe A4); publisher/rights defaulted `''` (extracted L1263/L1265: `publisher: '',` / `rights: '',`); OPF `dcterms:modified` = import time (extracted L1227/L1236; core value 2024-04-01 discarded, probe A6). No user-facing warning anywhere.
4. **Minor — Stray CSS fragment produces invalid, brace-imbalanced stylesheet.** `markdownImporter.ts:589-590` — extracted fragment (orphan declarations after the `pre code { … }` rule closes at L588):
   ```
   589:   padding: 0;
   590: }
   ```
   *Expected:* balanced CSS. *Observed:* `{`=17, `}`=18 (imbalance −1, probe C11 FAIL); the defective string is bundled verbatim as `OEBPS/Styles/style.css` (2019 bytes, probe X5). Real CSS parsers skip orphan declarations/stray braces and continue, so rendering is practically unaffected — bounded defect, but the file is not valid CSS and EPUBCheck/linters would flag it.
5. **Minor — Image alt text read only from `wp:docPr`; `pic:cNvPr descr` ignored.** `docxImporter.ts:419-420` (`findDescendants(child, 'docPr')[0]`; `descr || title || ''`), emitted at extracted L421: `` rawHtml += `<img src="../${escapeHtml(assetHref)}" alt="${escapeHtml(alt)}" />`; ``. *Observed:* drawing whose alt lives only in `pic:cNvPr` renders `alt=""` (probe X2; dump line 122 `src="../Images/1_referenced.png" alt=""`); drawing with `wp:docPr descr` gets proper alt (probe X2b; dump line 123 `alt="An alt-rich picture"`). Accessibility gap for the (common) case where alt is stored only in picture non-visual properties.
6. **Minor — No cover detection whatsoever.** docxImporter.ts:973-1289 never assigns `coverManifestId`/`coverImageUrl`/`coverMediaType` (project.ts:288-290 left unset; probe A9). *Consequence:* library cover thumb never generated (EpubContext.tsx:729-736); export cover paths are conditional (epubExporter.ts:140/332) and skip cleanly. No crash — just no cover art for any DOCX import.
7. **Minor — Orphan images bundled.** The image loop imports *every* image relationship in `document.xml.rels` (docxImporter.ts:1005-1044), referenced or not. *Observed:* unreferenced rel bundled as `OEBPS/Images/2_orphan.png` (70 bytes) with zero references in any chapter or nav (probe X3). Package bloat only.
8. **Minor — Flat TOC ignores sub-headings.** Toc entries built at docxImporter.ts:1170-1176 with `level: 1`; `children` (project.ts:37) never populated. *Observed:* chapter 2 contains `<h2>Inner Council</h2>` (dump line 120) yet toc has exactly two flat level-1 entries (probe C12). TocManager recurses into `children` when present (TocManager.tsx:45-46/64), so the panel renders fine — fidelity gap, not breakage.
9. **Informational — No `strong`/`em` rules in the default stylesheet.** `getDefaultMarkdownStyles()` covers h1-h6/table/img but has no `strong`/`em` selectors, while the markdown converter emits those elements (extracted markdownImporter.ts:162-171, e.g. `processed.replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>');`). Relies on UA defaults; visually acceptable. (DOCX bold/italic emission is sibling-report scope.)
10. **Informational (environment, NOT a production defect) — `xmlns` duplication is a jsdom serializer artifact.** Under jsdom, `wrapInXhtml`'s self-validation warns "duplicate attribute: xmlns" and falls back to regex fixes (htmlUtils.ts:850-855 warn → L861-880 fallback); probe observed exactly 4 warnings = 2 imports × 2 chapters (X7). Minimal repro (`repro-xmlns.mjs`) shows the DOM holds 4 attributes with **no** duplication, but jsdom's XMLSerializer emits the element-namespace `xmlns` *in addition to* the literal one even when only one was set — a documented divergence (jsdom/w3c-xmlserializer#14); browsers do not inject `xmlns` for HTML documents, so production takes the primary path. The fallback output was itself verified well-formed (C7), so even the artifact path is safe.
11. **Informational (risk) — Namespace-agnostic core.xml lookup.** `parseCoreProperties` matches DC fields by localName via `findDescendants` (docxImporter.ts:113-127, used at L162-165); a non-DC `title`/`creator` element (e.g. inside an embedded object) could be selected. Not observed in the probe; defensive note for future hardening.

## Verdict

| Area | Verdict | Justification |
|---|---|---|
| Metadata mapping | PASS-WITH-CONCERNS | Title cascade, creator, description, subjects, pubdate all correct (A7/A8); concerns: core fields silently discarded (Issue 3), publisher/rights empty. |
| Identifier | PASS-WITH-CONCERNS | Always regex-valid, no in-book collisions (A2); random-per-import identity churn + shared fallback UUID in degraded environments (Issue 2). |
| Language | PASS-WITH-CONCERNS | Works end-to-end with no crash/data loss, but the `dc:language` claim is actively false for non-English books — the audit's only Major issue (Issue 1). |
| Chapter/TOC/Spine/Manifest structure | PASS-WITH-CONCERNS | C1-C6 + C10 all pass; bounded concerns: flat TOC (Issue 8), orphan-image bloat (Issue 7). |
| XHTML assembly | PASS | C7/C8 pass; `wrapInXhtml` contract fully upheld; the only warnings proven to be a harness artifact (Issue 10). |
| Assets/CSS/Cover | PASS-WITH-CONCERNS | Images/assets correct (X2/X2b/X5); CSS stray fragment tolerated by parsers (Issue 4), no cover (Issue 6), alt gap (Issue 5). |
| Downstream compatibility | PASS-WITH-CONCERNS | `.chronicle` round-trip, EPUB export, library, and UI all function; every field gap degrades gracefully (field-gap table). |

**Overall: PASS-WITH-CONCERNS** (worst-area rule). No Critical issues — nothing breaks save-as-`.chronicle`, EPUB export, editing, or navigation (C1-C10, X1-X6 pass; C11's CSS defect is parser-tolerated). One Major issue (hardcoded English language claim). The plan's FAIL criteria (downstream breakage) were not observed anywhere. All 7 seed observations (plan L172-179) were independently re-verified and confirmed: #1→Issue 2, #2→Issue 1, #3→Issue 6, #4→Issue 4, #5→Issue 8, #6→Issue 7, #7→Issue 3.

## Notes

- **Dynamic probe outcome:** executed successfully (Phase 5 not skipped). 28 pass / 1 intentional fail (C11 expect-fail). Harness: `metadata\{entry.ts, build.mjs, probe.mjs, repro-xmlns.mjs, extract-ranges.mjs}` → `out\entry.mjs` (rolldown bundle of the real repo sources, 0 warnings); jsdom imported read-only from sibling scratch `flow\node_modules`; jszip from repo `node_modules`; Node v22.23.3; `URL.createObjectURL` stubbed. Full results: `metadata\probe-output.txt`.
- **Could not verify (and why):** real-browser XMLSerializer behavior (inferred from jsdom/w3c-xmlserializer#14 + DOM-level attribute inspection; Issue 10); EPUBCheck validation of the generated OPF/XHTML (structural XML parsing only — no EPUBCheck binary in scope); rendered appearance of the defective CSS in actual readers (reasoned from CSS error-recovery rules).
- **Repo checks:** `tsc -p tsconfig.app.json` PASS (read-only, noEmit). `npm run lint`: 8 errors / 102 warnings, all pre-existing and outside the audited import path (3 parsing errors in untracked `feedback-viewer/src-tauri/target/**` build artifacts; unused `_force`/`_` variables in `EpubContext.tsx` et al.). No test framework exists in the repo (`package.json` has no `test` script), so verification = static trace + dynamic probe + typecheck + lint.
- **Git hygiene:** final `git status --porcelain` = `?? .opencode/` + `?? .pipeline/` only — zero application files created or modified; no commits made; sibling scratch dirs `flow\`, `splitting\`, `fidelity\` untouched (read-only use of `flow\node_modules`).
- **Pointers for sibling findings:** splitter internals (`splitDocxBlocksIntoChapters`, `detectedTitle`/`detectedAuthor` provenance) → `splitting` finding; DOCX→HTML element fidelity (bold/italic/style, table/image content conversion) → `.pipeline/reports/docx-content-fidelity.md`; import UI flow/call sites → `flow` finding. This report deliberately does not re-judge those areas.