# AUDIT PLAN — `metadata-and-book-structure`

**Finding:** "Book metadata, TOC/manifest/spine, and XHTML assembly" (DOCX import, commit `fd1de43`)
**Deliverable:** An audit/verification report at `.pipeline/reports/metadata-and-book-structure.md`.
**Nature of engagement:** READ-ONLY audit. Verify behavior, write a detailed report. **Do NOT modify any application source file, any test, or any other finding's plan/report.** The executor may only create/modify files under `C:\Projects\Chronicle\.pipeline\` (reports; this plan) and may use the scratch dir `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\` for throwaway tooling.

---

## Ground rules (binding on the executor)

1. **Never retype literals.** Whenever you compare or quote a regex, string literal, CSS fragment, or XML template (e.g. the `isGenericCoreTitle` regex at `docxImporter.ts:1075`, the fallback chain at `L1087-1091`, `normalizeBookIdentifier`'s `VALID_UUID_URN_RE` at `epubExporter.ts:7`, CSS snippets from `markdownImporter.ts:516-624`), **extract the exact text from the source file programmatically** (read the file, copy bytes) into your notes/report. Transcribing by hand caused artifacts in a previous plan. If you build check scripts, read the literals from the source at runtime rather than embedding copies.
2. **No application code changes.** Not even "temporary" edits. Dynamic probing (Phase 5) must run entirely from the scratch dir outside the repo.
3. **Cite `file:line` for every claim** in the report, using the line numbers as of commit `fd1de43` (verify with `git rev-parse HEAD`; if HEAD moved, re-verify cited ranges before trusting the map below).
4. Do not touch `.pipeline/plans/chapter-splitting-strategies.md`, `docx-content-fidelity.md`, `docx-import-flow.md`, or any other finding's files.
5. No test framework exists. All verification is via static reading, scripted structural checks over source-derived data, and (optionally) a Node scratch harness.

---

## Verified code map (line numbers read & confirmed on `fd1de43`)

| File | Range | What it is |
|---|---|---|
| `src/services/epub/docxImporter.ts` | L14-20 | `DocxMetadata` interface (title, creator, description, subjects, pubdate — no language field) |
| same | L53-63 | `MIME_BY_EXT` map (png/jpg/jpeg/gif/webp/svg/bmp/tif/tiff) |
| same | L154-189 | `parseCoreProperties` — parses `docProps/core.xml` |
| same | L321, L327-348 | `RelsInfo.images` map; `parseDocumentRels` (L348: rel-id → normalized zip path) |
| same | L409-423 | Image emission in `parseRun`: `<img src="../{assetHref}" ...>` (L421) |
| same | ~L860-967 | `splitDocxBlocksIntoChapters` tail (strategies B/C/D, fallback section L960-963) |
| same | **L973-1289** | `parseDocxToBook` — the assembly function under audit (sub-ranges below) |
| same | L977-995 | Zip load; `word/document.xml` required (throws L980-982); optional styles/numbering/rels/core.xml via `?.` (L984-990); `parseCoreProperties(coreXml)` L992 |
| same | L998-1044 | Image asset loop (href `Images/{n}_{safeName}` L1017, fullPath `OEBPS/...` L1018, id `img-{n}` L1019, Blob+blobUrl L1025-1026, `assets.push` L1028-1036, `manifest[assetId]` L1038-1043) |
| same | L1047-1064 | document.xml parse (parsererror throw L1049-1051; missing body throw L1053-1056); block parse L1058-1064 |
| same | L1066-1091 | Title fallback chain (`isGenericCoreTitle` regex L1073-1076; provisional title L1078-1079; final cascade L1086-1091) |
| same | L1093-1099 | creator cascade L1093-1096; **`const language = 'en'` L1097**; pubdate L1098; **`normalizeBookIdentifier()` called with NO argument L1099** |
| same | L1102-1134 | CSS from `getDefaultMarkdownStyles()` L1102; `rawFiles` style.css L1105; CSS asset unshift (no blobUrl) L1107-1114; `manifest.style` L1116-1121; `manifest.nav` L1122-1128; `manifest.ncx` L1129-1134 |
| same | L1136-1179 | Chapter loop: ids `chapter-{n}` L1142, href `Text/chapter{n}.xhtml` L1143, `injectAssetUrls` L1146, `wrapInXhtml(..., ['../Styles/style.css'], { lang: language })` L1147, `calculateWordCount(editableContent)` L1148, manifest L1150-1155, spine L1157, chapter object L1159-1168, **flat toc entries `toc-chapter-{n}` level 1 L1170-1176**, rawFiles per chapter L1178 |
| same | L1181-1187 | `META-INF/container.xml` |
| same | L1189-1202 | `OEBPS/nav.xhtml` (flat `<ol>`, hrefs = chapter hrefs, `escapeXml` on both href & title) |
| same | L1204-1225 | `OEBPS/toc.ncx` (dtb:uid = identifier L1207, navpoint ids `navpoint-{idx+1}`, playOrder, depth 1) |
| same | L1227-1252 | OPF template (unique-identifier `pub-id`, dc:identifier/title/creator/language/date L1231-1235, `dcterms:modified` = **now** L1227/1236, manifest loop L1238-1247, spine `toc="ncx"` L1248-1250) |
| same | L1254-1289 | Returned `EpubBook` literal (metadata L1258-1268 incl. `publisher: ''`, `rights: ''`, description/subjects from core; `folders: []` L1272; tocPath/navPath L1274-1275; `originalFileName` L1278; writerData L1279-1288 with `synopsis: coreMeta.description || ''`) |
| `src/services/epub/epubExporter.ts` | L7 | `VALID_UUID_URN_RE` |
| same | L13-35 | `deterministicUuidUrn(seed)` (FNV-style 4×32-bit hash → v4/variant bits) |
| same | L41-56 | `normalizeBookIdentifier(rawIdentifier?)`: empty → `crypto.randomUUID()` urn, else deterministic `'chronicle-default-book'` seed; `urn:uuid:` prefix → pass-through if valid else rehash; other strings preserved |
| same | L106, L187, L211, L236-239, L293, L351, L475 | Export re-normalizes identifier; rewraps chapter XHTML with `lang: book.metadata.language` (L187); asset bytes = `asset.data ?? rawFiles.get(fullPath)` (L211); rawFiles fallback for manifest items (L236-239); `lang = meta.language?.trim() || 'en'` (L293) → `dc:language` (L351) |
| `src/services/epub/markdownImporter.ts` | L516-624 | `getDefaultMarkdownStyles()` — CSS covering body, h1-h6, p, blockquote, pre/code, hr, ul/ol/li, table/th/td, img. **Anomaly at L584-590: after the `pre code { ... }` block closes at L588 there is a stray fragment `  padding: 0;` (L589) and `}` (L590) — brace-balance defect to confirm.** |
| `src/services/epub/htmlUtils.ts` | L9-24 | `calculateWordCount` (regex strip of tags/entities, count `\S+`) |
| same | L164-235 | `injectAssetUrls`: parses as text/html, maps `asset.fullPath → asset.blobUrl`, resolves `<img>/<image>` src via `resolvePath(chapterFullPath, src)`, swaps in blobUrl + `data-original-src`; strips dark colors; returns `doc.body.innerHTML` |
| same | L240-278 | `restoreAssetUrls` (inverse; relevant to save round-trip) |
| same | L777-881 | `wrapInXhtml`: HTML-parse → append `<link>` per cssHref → set xmlns/xmlns:epub/xml:lang/lang (defaults `'en'` L785) → `normalizeHtmlForEpub3` → XMLSerializer → strip decl/doctype → `sanitizeXmlEntities` → re-validate via `application/xhtml+xml` parse (L850-854) → regex fallback L861-880 |
| same | L887-912, L917-924 | `sanitizeXhtmlDocument`, `escapeXml` |
| `src/types/project.ts` | L1-14 | `EpubMetadata` (title, creator, language, identifier, publisher, pubdate, rights, description, subjects; optional series/seriesIndex/modified) |
| same | L16-24, L26-29, L31-38, L50-60, L62-70 | `EpubManifestItem`, `EpubSpineItem`, `EpubTocItem` (level, `chapterId?`, `children?`), `EpubChapter`, `EpubAsset` (`blobUrl?`, `data?`) |
| same | L276-296 | `EpubBook` (required: metadata, manifest, spine, chapters, toc, assets, rawFiles, originalFileName; **optional cover fields** `coverManifestId?`/`coverImageUrl?`/`coverMediaType?`/`coverCustomized?`; `folders?`) |
| `src/context/EpubContext.tsx` | L61, L1953, L2161, L3366 | `parseDocxToBook` import sites (file-open, tauri path open, cloud download) |
| same | L1438-1502 | `createSessionFromBook`: CSS extraction = first asset with `mediaType` containing `css` **and** `data` → TextDecoder; else scan `rawFiles` for `.css`; else `CSS_PRESETS[0].css` (L1457-1473); `activeChapterId` = requested or `chapters[0].id` (L1475-1477) |
| same | L714-767 | `recordToLibrary`: id = `local:${filePath ‖ metadata.identifier ‖ metadata.title}` (L724-727); title fallback `'Untitled Manuscript'` (L745); author = `metadata.creator` (L746); totalWords from `chapters[].wordCount ‖ calculateWordCount(content)` (L738-741); cover thumb only if `coverImageUrl` (L729-736) |
| same | L1950-2009 | DOCX import path: parse → `createSessionFromBook(book,'local',chroniclePath,null,true,chapters[0]?.id)` (L1957-1964) → `extractCssFromBook` (L1975) → `recordToLibrary(..., 'docx')` (L1996-2003) |
| `src/services/epub/projectFormat.ts` | L110-137, L144-154, L202-215 | `.chronicle` serialization: spine.json; per-chapter JSON (`content`, `originalXhtml`, `wordCount`, `folderId`); assets keyed by `asset.id` with `data ?? rawFiles` fallback; `raw_files/` zip folder keeps structural `.xml/.opf/.ncx/...` |
| `src/services/library/libraryStorage.ts` | L165 | localStorage lean-item cache (`LibraryBookItem` only — no full book) |

Module graph note: `parseDocxToBook`'s transitive imports are jszip + htmlUtils + epubExporter + markdownImporter + pathUtils + types only (commentHighlightService import is type-only). No React in the graph — relevant to Phase 5 feasibility.

---

## Phase 1 — Static trace (read the code; record evidence, do not judge yet)

For each step, copy exact source excerpts (extracted, not retyped — Ground rule 1) into scratch notes under the temp dir.

1. **1.1 core.xml parsing** — `docxImporter.ts:154-189`. Record: how namespace-agnostic lookup works (`findDescendants` matches `localName`, L113-127, used at L162-165); which DC fields are read (title, creator, description, subject, created — L167-171); subjects split on `/[,;]/` (L173-175); pubdate = `^(\d{4}-\d{2}-\d{2})` prefix of `dcterms:created` (L177); **what is NOT read: `dc:language`, `dc:publisher`, `dc:rights`, `dcterms:modified`, `dc:contributor`**. Failure modes: missing file → `{}` (L155); parsererror → `{}` (L160); exception → `{}` (L186-188). Confirm `findDescendants(root,'title')` cannot pick up a non-DC `title` element (e.g. inside an embedded object) — note risk, severity later.
2. **1.2 core.xml call site** — `docxImporter.ts:984-992`: `zip.file('docProps/core.xml')?.async('string')` optional; `parseCoreProperties(undefined)` → `{}`. Confirm no other metadata source exists (no app.xml read — grep `app.xml` in the file; expected: none).
3. **1.3 Title chain** — `docxImporter.ts:1066-1091`. Trace and document the full cascade with the exact regexes: filename → `baseFileName` (strip `.docx`, L1067) → `cleanBaseTitle` (`[-_]+`→space + first-letter uppercase, L1068-1071) → `isGenericCoreTitle` (L1073-1076) → `provisionalTitle` (L1078-1079, also seeds the splitter) → splitter `detectedTitle` (from first-heading detection; splitter internals are covered by the `docx-content-fidelity` finding — here only record what `detectedTitle` can be) → final title cascade L1087-1091 incl. `isGenericFileTitle` L1086 and ultimate `'Untitled Manuscript'`. Verify every branch yields a non-empty string.
4. **1.4 Author chain** — `docxImporter.ts:1093-1096`: core creator (rejected if matches the generic-name regex at L1094 — extract it exactly) → splitter `detectedAuthor` → `'Unknown Author'`. Note: **no `dc:contributor` / last-name-by default; `'Unknown Author'` placeholder flows into EPUB `dc:creator`** (L1233) and library `author` (EpubContext L746).
5. **1.5 Identifier** — `docxImporter.ts:1099` calls `normalizeBookIdentifier()` **with no argument** → `epubExporter.ts:41-56`: empty-trim branch → `crypto.randomUUID()` when available, else `deterministicUuidUrn('chronicle-default-book')` (L44-47). Record consequences: (a) identifier is **random per import** — two imports of the same file get different `urn:uuid`s; (b) in an environment without `crypto.randomUUID` **every** import gets the *same* identifier; (c) core.xml / docProps contain no identifier source, so document-supplied ISBN/UUID (if any) is discarded. Validate output against `VALID_UUID_URN_RE` (L7) by executing `deterministicUuidUrn` logic mentally or via Phase 5: confirm version/variant bits (L30-32) produce a string matching the regex.
6. **1.6 Language & dates** — `docxImporter.ts:1097-1098`: hardcoded `'en'`; `pubdate = coreMeta.pubdate || today`. Trace where language surfaces: chapter XHTML via `wrapInXhtml(..., { lang: language })` (L1147) → `htmlUtils.ts:785,794,826-831`; nav.xhtml `xml:lang`/`lang` (L1191); OPF `xml:lang` (L1229) and `dc:language` (L1234); EPUB export re-derivation `epubExporter.ts:293,351,475,187`. Also record: OPF `dcterms:modified` = import time (L1227/1236) and `EpubMetadata.modified` left unset (compare `project.ts:13`).
7. **1.7 Chapter object construction** — `docxImporter.ts:1140-1179`. For each field record source & transformation: `id=chapter-{n}` (L1142), `href=Text/chapter{n}.xhtml` (L1143), `fullPath=OEBPS/Text/chapter{n}.xhtml` (L1144), `title=section.title` (L1145), `content=injectAssetUrls(section.html, fullPath, assets)` (L1146 — image srcs emitted at L421 as `../Images/{n}_{safeName}` resolve against `OEBPS/Text/` to asset `fullPath` `OEBPS/Images/...`; confirm the resolution matches `htmlUtils.ts:187` + `pathUtils.resolvePath`), `originalXhtml=wrapInXhtml(section.html, title, ['../Styles/style.css'], {lang})` (L1147), `order=index` (L1166), `wordCount=calculateWordCount(editableContent)` (L1148 — note: counted on **content**, not on originalXhtml), `folderId` unset (optional). Manifest entry L1150-1155; spine `{idref}` L1157; toc entry `{id: toc-chapter-{n}, title, href, chapterId, level: 1}` L1170-1176 — **flat; `children` never populated; no nesting even when chapters contain sub-headings**. rawFiles gets the originalXhtml L1178.
8. **1.8 Asset construction** — `docxImporter.ts:998-1044` (images) and `L1102-1121` (CSS). Record: image id/href/fullPath/mediaType derivation (L1013-1019), filename sanitization regex L1014 (extract exactly), unknown-ext → `image/png` fallback L1016, dedup via `seenMediaPaths` L1006, missing-zip-entry skip L1009-1010, blobUrl creation L1025-1026 (**note: `URL.createObjectURL` is browser-only — a static-audit observation for the harness, not a code bug in-app**), assets carry `data: bytes` L1035 (satisfies `projectFormat.ts:147-150` and `EpubContext.tsx:1460`). **Orphan-image note:** the loop imports *every* image in `document.xml.rels`, even ones never referenced in the body — flag as minor (bloat). CSS: `getDefaultMarkdownStyles()` (markdownImporter L516-624); asset id `style`, no blobUrl (editor loads CSS separately via EpubContext) ; **confirm the L584-590 stray-fragment defect** by counting braces / parsing the returned CSS (Phase 5 can do this without DOM). **Cover:** grep `coverManifestId|coverImageUrl|cover` in docxImporter L973-1289 — expected **none**; EpubBook cover fields (project.ts:288-291) all left unset; no first-image-as-cover heuristic. Record as observation (consumer impact in Phase 3).
9. **1.9 TOC/nav/manifest/spine/OPF assembly** — `docxImporter.ts:1116-1134` (style/nav/ncx manifest entries), L1181-1252 (container, nav.xhtml, toc.ncx, OPF templates). Verify from the templates: every manifest item has a producer writing bytes to `rawFiles` — style→L1105, nav→L1202, ncx→L1225, chapters→L1178, images→L1023; container.xml→L1187. Verify nav/ncx hrefs are OPF-relative and match manifest hrefs exactly (`escapeXml` applied, L1197/1219/1242). Note OPF here is a *snapshot*; real EPUB export regenerates via `epubExporter.ts` (L106+), so OPF-snapshot staleness matters mainly for `.chronicle` raw_files fidelity (`projectFormat.ts:202-215`).
10. **1.10 Id uniqueness & determinism** — enumerate every id namespace produced: `chapter-{n}`, `img-{n}`, `style`, `nav`, `ncx`, toc `toc-chapter-{n}`, ncx `navpoint-{n}`, OPF `pub-id`/`creator`. All deterministic except the book identifier (1.5). Cross-namespace collisions are structurally impossible (distinct prefixes); verify no numeric aliasing (e.g. `img-1` vs `chapter-1` are different strings) and confirm the counter for images starts at 1 and increments only for imported entries (L1004-1020).
11. **1.11 XHTML wrapping contract** — `htmlUtils.ts:777-881`. Record the output contract the audit will check against: XML declaration + `<!DOCTYPE html>` prepended (L847), xmlns + xmlns:epub on root (L824-825), `xml:lang`/`lang` (L794, 826-831), `<meta charset="utf-8"/>` (L796), escaped title (L783), one `<link rel="stylesheet" type="text/css">` per cssHref (L806-814), self-closing voids via XMLSerializer or regex fallback (L836-838, L868), named entities → numeric refs (L845, `sanitizeXmlEntities`), and the built-in XML re-validation with `parsererror` check (L850-855). Note the **relative CSS href `../Styles/style.css`** passed at docxImporter L1147 resolves correctly from `OEBPS/Text/` → `OEBPS/Styles/style.css` (asset fullPath L1110). Note `wrapInXhtml` is also re-invoked on every edit-save (`EpubContext.tsx:1513-1516`) *without* the cssHrefs/lang options — record that asymmetry as context (out of scope for a defect claim; the importer's own output is in scope).

---

## Phase 2 — Structure checklist (verify against a synthetic book)

Produce a synthetic `EpubBook` — either (a) hand-built by copying the exact assembly outputs traced in Phase 1 into a JSON scratch fixture, or (b) generated by the Phase 5 harness. Then run these checks (script them in the scratch dir; literals like folder prefixes must be extracted from `docxImporter.ts`, not retyped):

| # | Check | Pass condition |
|---|---|---|
| C1 | Manifest ⇄ bytes | Every `manifest[*].fullPath` has a `rawFiles` entry (chapters, images, style, nav.xhtml, toc.ncx); `META-INF/container.xml` present; `container.xml` rootfile path == `book.opfPath` |
| C2 | Manifest ⇄ hrefs | Every `manifest[*].href` is OPF-relative; `fullPath == opfDir + href` for all items; no `..` or absolute paths |
| C3 | Folder convention | Chapter hrefs under `Text/`, images under `Images/`, CSS under `Styles/` (extract the exact prefixes from L1017, L1109, L1143 and compare); `fullPath` prefixed with `OEBPS/` consistently |
| C4 | Chapters ⇄ toc ⇄ spine | `chapters.length === spine.length === toc.length`; each spine `idref` ∈ manifest ids and matches a chapter id 1:1 in order; each toc `href` resolves to a chapter manifest item; each toc `chapterId` matches; no duplicates |
| C5 | Id uniqueness | All manifest ids unique (Set size check); all toc ids unique; all asset ids unique; no id appears in two namespaces |
| C6 | Id pattern | Manifest ids match `/^(chapter-\d+\|img-\d+\|style\|nav\|ncx)$/` (derive from code, don't trust this row blindly); toc ids `toc-` + chapter id |
| C7 | XHTML well-formedness | Each `chapters[].originalXhtml`: starts with XML decl, has DOCTYPE, root `<html xmlns=...>`; **re-parse with an XML parser (jsdom or Phase 5 harness) and assert no `parsererror`**; `<title>` non-empty & escaped; exactly one `<link ... href="../Styles/style.css">`; `lang` attr present |
| C8 | Relative links resolve | From each chapter fullPath, resolve `../Styles/style.css` and every remaining `<img src>` (after `restoreAssetUrls` semantics) against the manifest/asset set — all must resolve to an existing asset fullPath |
| C9 | Word counts | `wordCount > 0` for every chapter with non-empty text content; equals `calculateWordCount(content)` recomputed from the fixture |
| C10 | Metadata validity | `metadata.identifier` matches `VALID_UUID_URN_RE` (extract the regex from `epubExporter.ts:7`); `metadata.language` non-empty; `title`/`creator`/`pubdate` non-empty; `description`/`subjects` arrays well-typed |
| C11 | CSS sanity | `getDefaultMarkdownStyles()` output: balanced braces `{`==`}` (expect this to **fail** if the L584-590 stray fragment is real — extract the fragment exactly and quote it); contains rules for h1-h6, table, img (adequacy for DOCX content: headings ✓, tables ✓, images ✓ — record which DOCX-emitted elements have no rule) |
| C12 | TOC depth vs content | If any chapter contains `<h2>`+ sub-headings, confirm toc still has only level-1 entries and no `children` — record as an observation (editor TOC panel fidelity), not automatically a defect |

---

## Phase 3 — Downstream-consumer compatibility (read-only trace)

Trace and record, with `file:line`, how the imported book is consumed; flag any field the importer omits that a consumer requires or degrades on:

1. **Session creation** — `EpubContext.tsx:1438-1502`: CSS extraction path (asset with `mediaType` containing `css` **and** `data` → importer's `style` asset qualifies, L1107-1114 provides both); fallback rawFiles scan would also work (L1105); `activeChapterId` from `chapters[0].id` ✓. Import call sites L1950-2009 (also L2161, L3366 — spot-check they pass the same shape).
2. **Library recording** — `EpubContext.tsx:714-767`: `metadata.title` (importer guarantees non-empty, Phase 1.3), `metadata.creator` (`'Unknown Author'` placeholder will display in the library — minor), word totals from `wordCount` ✓, cover thumb **never generated** because `coverImageUrl` is unset (L729-736) → library entries for DOCX imports have no cover art. `libraryStorage.ts` stores only the lean item (L165) — no full-book serialization risk.
3. **`.chronicle` save** — `projectFormat.ts:110-137,144-154,202-215`: chapters serialize `content` + `originalXhtml` (both present ✓); assets serialize via `asset.id` + `data` (present for images L1035 and CSS L1113 ✓); `raw_files/` keeps structural XML/OPF/NCX (all present ✓). Verify deserialize path (`projectFormat.ts:333-389`) restores `rawFiles` incl. chapter files (L389 rebuilds from chapters if absent) — confirm round-trip of `toc`, `manifest`, `metadata` fields the importer sets (read the corresponding serialize lines ~L60-110 and deserialize ~L333-400 yourself; record anything the importer sets that isn't persisted, e.g. `assets[].blobUrl` is inherently lost — verify consumers re-derive blobUrls on load or tolerate absence, e.g. `injectAssetUrls` L176-180 skips assets without blobUrl).
4. **EPUB export** — `epubExporter.ts`: re-normalizes identifier (L106 — importer's random UUID passes `VALID_UUID_URN_RE`); asset bytes from `data ?? rawFiles` (L211) ✓; rawFiles fallback for manifest items missing from assets (L236-239) ✓; `dc:language` from `metadata.language` (L293/351) — always `en` (Phase 4); cover: grep how exporter emits cover (`<meta name="cover">`/cover image manifest property) and confirm absence of cover fields degrades gracefully (no crash, just no cover).
5. **TOC panel / metadata editor UI** — grep for consumers of `book.toc` (nesting expectations: `EpubTocItem.children` exists in the type, project.ts:37 — check whether any UI recurses into `children` and how it renders flat level-1 entries) and of `metadata.*` fields in the metadata editor (which fields are editable/displayed: grep `metadata.publisher`, `metadata.rights`, `metadata.subjects`, `metadata.description` in components) to confirm the importer's empty-string/empty-array defaults (L1263, L1265-1267) render acceptably.
6. **Field-gap table** — produce a table: importer-omitted/empty field → consumer that reads it → impact. Candidates to confirm: `coverImageUrl`/`coverManifestId` (library cover + export cover), `metadata.modified` (project.ts:13), `metadata.publisher`/`rights` (always `''`), `folders` (`[]`), toc nesting, `assets[].blobUrl` after `.chronicle` round-trip, `dc:contributor`, document-supplied ISBN discarded (Phase 1.5).

---

## Phase 4 — Language assessment

1. Confirm the single decision point: `docxImporter.ts:1097` `const language = 'en'` — no core.xml `dc:language` read (Phase 1.1/1.2), no UI prompt in the import path (grep the three call sites L1953/L2161/L3366 and surrounding lines for any language selection — expected none).
2. Surface map (from Phase 1.6): chapter XHTML `lang`/`xml:lang` (L1147 → htmlUtils L794/826-831), nav.xhtml (L1191), OPF `xml:lang` + `dc:language` (L1229/1234), EPUB export (epubExporter L187/293/351/475).
3. Impact analysis: for non-English manuscripts (the splitter itself recognises non-English headings — `CHAPTER_HEADING_PATTERN` L65-66 includes *chapitre/capítulo/capitolul/kapitel*), the book is **declared** English: affects e-reader hyphenation/font selection, EPUBCheck language correctness, and accessibility. No data loss, no crash. Classify severity: **minor-to-major metadata gap** (recommend major if the rubric weights spec conformance, since `dc:language` is a normative EPUB element and the claim "en" is actively false for e.g. a Romanian manuscript); document the cheap fix surface (read `dc:language` in `parseCoreProperties`) without implementing it.

---

## Phase 5 — Optional dynamic probe (best-effort; skip cleanly if blocked)

Scratch dir: `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\`. **The audit must be fully executable without this phase** (Phases 1-4 are static); attempt only if `npm install` reaches the network.

1. `npm init -y` + `npm install jsdom jszip` in the scratch dir (repo already has `jszip` + `rolldown` in node_modules; do **not** install into the repo).
2. Bundle the real modules (do not re-implement — Ground rule 1): create `entry.ts` in scratch containing only `export { parseDocxToBook } from '<absolute path>/src/services/epub/docxImporter'; export { getDefaultMarkdownStyles } from '.../markdownImporter'; export { normalizeBookIdentifier, ... } from '.../epubExporter';` and bundle with the repo's `rolldown` to CJS/ESM for Node. The module graph is jszip-only (see code-map note) so this should work; if bundling fails, fall back to Phase 1-4 + hand-built fixture and record the skip reason.
3. Install jsdom globals (`DOMParser`, `XMLSerializer`, and a `URL.createObjectURL` stub if needed) before importing the bundle; Node 22 provides `Blob`, `TextEncoder`, `crypto.randomUUID` natively.
4. Build a synthetic minimal `.docx` with jszip in scratch: `word/document.xml` (≥3 paragraphs, one heading matching `CHAPTER_HEADING_PATTERN` — extract the pattern from source, L65-66 — plus 2 more sections, one image `drawing/blip` referencing a rel), `word/_rels/document.xml.rels` (image rel + one tiny PNG byte fixture), optionally `docProps/core.xml` (dc:title, dc:creator, dcterms:created).
5. Run `parseDocxToBook`, JSON-dump (converting `rawFiles` Map → entries, `Uint8Array` → lengths) `metadata`, `toc`, `manifest`, `spine`, chapter ids/titles/wordCounts, asset ids/hrefs; run Phase 2 checks C1-C12 programmatically; also assert `originalXhtml` re-parses cleanly under jsdom's `application/xml` mode and that a second import produces a *different* `metadata.identifier` (confirms Phase 1.5 finding).
6. Also exercise `getDefaultMarkdownStyles()` → brace-balance + C11, and `normalizeBookIdentifier()` output vs `VALID_UUID_URN_RE`.
7. If any step fails (network, bundler), stop, keep the static findings, and note in the report "dynamic probe skipped: <reason>".

---

## Phase 6 — Verdict rubric

For each checklist area (Metadata mapping; Identifier; Language; Chapter/TOC/Spine/Manifest structure; XHTML assembly; Assets/CSS/Cover; Downstream compatibility), assign:

- **PASS** — behavior matches contract; no consumer impact; spec-conformant.
- **PASS-WITH-CONCERNS** — works end-to-end but with defects that are real yet bounded (e.g. cosmetic metadata gaps, non-deterministic identifier, flat TOC where nesting is unavailable, orphan images bundled, CSS stray fragment that browsers tolerate).
- **FAIL** — downstream breakage: save/export fails, TOC/manifest unresolvable, duplicate ids in the exported OPF, empty chapter set for a non-empty document.

Severity mapping (use in the Issues table):
- **Critical** = downstream breakage (save-as-.chronicle throws, EPUB export fails, TOC empty, unresolvable href that breaks export).
- **Major** = spec violations without immediate crash (duplicate manifest ids, hrefs that don't resolve per EPUB rules, wrong `dc:language` claim, identifier reuse/collision across books if it breaks library identity).
- **Minor** = cosmetic/UX metadata gaps (empty publisher/rights, no cover art for imports, `'Unknown Author'` placeholder, orphan image bloat, CSS stray fragment tolerated by parsers).

Overall verdict = worst area verdict, with per-area table.

---

## Phase 7 — Report structure (`.pipeline/reports/metadata-and-book-structure.md`)

```
# Audit Report — metadata-and-book-structure (DOCX import)
## Scope            (commit fd1de43; files/ranges audited; what is out of scope: chapter-splitting logic, content fidelity, docx-import-flow — covered by sibling findings)
## Method           (static trace + structural checks + [dynamic probe result or skip reason]; tooling used; literal-extraction rule honored)
## Metadata analysis (title chain w/ exact regexes; author chain; identifier path incl. random-per-import finding; language; pubdate/dcterms:modified; discarded core.xml fields; DocxMetadata vs EpubMetadata gap)
## Book-structure verification table (C1-C12 × result × evidence file:line)
## Downstream-consumer compatibility (field-gap table from Phase 3.6; .chronicle round-trip; EPUB export; library; TOC panel)
## Language assessment (Phase 4)
## Issues (numbered; severity per rubric; each with file:line evidence and extracted literal; expected vs observed)
## Verdict (per-area + overall, one line of justification each)
## Notes (dynamic-probe outcome; anything the executor couldn't verify and why; pointers for sibling findings)
```

Seed observations to confirm or refute (from planning reads — do not copy into the report without re-verifying):
1. `normalizeBookIdentifier()` invoked argument-less at `docxImporter.ts:1099` → random `urn:uuid` per import; shared-uuid fallback `'chronicle-default-book'` when `crypto.randomUUID` is missing.
2. `language = 'en'` hardcoded (`docxImporter.ts:1097`) despite the splitter's multilingual heading pattern (`docxImporter.ts:65-66`).
3. No cover detection whatsoever (`docxImporter.ts:973-1289` never sets `coverImageUrl`/`coverManifestId`) → library/export have no cover for DOCX imports.
4. `getDefaultMarkdownStyles` stray CSS fragment at `markdownImporter.ts:589-590` (brace imbalance) — confirm programmatically.
5. TOC is flat level-1 only (`docxImporter.ts:1170-1176`); `EpubTocItem.children` unused by this importer.
6. Orphan images (in rels but not referenced in body) are still imported (`docxImporter.ts:1005-1044` iterates all rels images).
7. Document-supplied identifier/ISBN/`dc:language` from core.xml are silently discarded.

---

## Definition of done

- Report exists at `.pipeline/reports/metadata-and-book-structure.md` with all Phase 7 sections filled.
- Every issue has severity + `file:line` + extracted (not retyped) literal evidence.
- Every checklist row C1-C12 has a result and evidence pointer.
- No file outside `.pipeline/` was created or modified (`git status` clean apart from `.pipeline/`); scratch tooling lived only in the temp dir.

## Constraints restated

**Do not edit application source code — not one line, not even temporarily.** This engagement is verification + reporting only. The only writable locations are `C:\Projects\Chronicle\.pipeline\` (this plan and the report) and `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\` (throwaway harness). Do not modify other findings' plan/report files.