# AUDIT PLAN — `docx-content-fidelity`

**Finding:** Content parsing fidelity (runs, paragraphs, tables, lists, images, styles)
**Repo:** `C:\Projects\Chronicle` @ commit `fd1de43` ("DocX Import", current HEAD)
**Engagement type:** Verification / audit ONLY. Produce a written report. **NO application code changes.**
**Your only output file:** `C:\Projects\Chronicle\.pipeline\reports\docx-content-fidelity.md` (create the `reports` dir).
**Scratch dir (throwaway tooling, outside repo):** `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\`

---

## 0. Ground rules (read first)

1. **Do not modify any file** outside `.pipeline\reports\docx-content-fidelity.md` and the scratch dir. In particular do NOT touch `.pipeline\plans\*.md`, `.pipeline\findings.json`, other findings' reports, or anything under `src\`, `src-tauri\`, `package.json`, lockfiles, etc. Running `npm install` inside the repo is forbidden; scratch installs only (see §5).
2. **Extract exact literals from source files — never retype them.** Any regex, string literal, XML construct name, or code snippet you quote in the report (e.g. the `CHAPTER_HEADING_PATTERN`, `SCENE_BREAK_PATTERN`, `SCENE`/`hr` triggers, entity maps, template strings at `docxImporter.ts` L421/L526/L562/L629/L697/L1017) must be obtained by reading/copying the file (e.g. `Get-Content`, or a small scratch script that prints the line), then pasted. Do not hand-transcribe from this plan or from memory — transcription artifacts invalidate evidence. Line numbers in this plan were verified against `fd1de43`; re-verify each before citing it in the report (paste the actual source line as evidence).
3. This audit covers **body-content fidelity only**. Chapter-splitting logic (`splitDocxBlocksIntoChapters`, L733–967) is a separate finding (`chapter-splitting-strategies`); EPUB packaging/metadata is `metadata-and-book-structure`; entry points are `docx-import-flow`; robustness/resource leaks are `error-handling-and-robustness`. Where a content-fidelity issue is entangled with those, note it briefly and cross-reference the finding id instead of auditing it.
4. All verdicts must cite `file:line` evidence (quote the line verbatim, per rule 2).

---

## 1. Verified code map (line numbers audited at `fd1de43`)

`src\services\epub\docxImporter.ts` (1290 lines):

| Symbol | Lines | Role |
|---|---|---|
| `MIME_BY_EXT` | 53–63 | ext→MIME map (png, jpg/jpeg, gif, webp, svg, bmp, tif/f); fallback `image/png` applied at L1016 |
| `CHAPTER_HEADING_PATTERN` / `SCENE_BREAK_PATTERN` | 65–66 / 68 | split heuristics / scene-break text match |
| `escapeHtml` | 78–85 | escapes `& < > "` and `'`→`&#39;` |
| `childElements` / `firstChild` / `getAttr` / `findDescendants` | 87–127 | DOM helpers; `getAttr` (L102–111) matches attr by localName, exact name, or `*:name` suffix (this is how `r:embed`, `w:val` are read) |
| `isToggleOn` | 129–133 | `<w:b/>` on; `w:val` of `0`/`false`/`off` = off; anything else = on |
| `parseStylesMap` | 194–227 | styles.xml → styleId → {name, basedOn, outlineLvl (from `pPr`)}. Reads NOTHING else: no `docDefaults`, no rPr fonts/sizes, no pPr `ind`/`spacing`/`jc` |
| `resolveStyleSemantics` | 229–273 | walks `basedOn` chain (cycle-guarded, L242); detects title/subtitle/quote by name/id; heading via outlineLvl 0–5 (+1) or name/id regex |
| `parseNumberingMap` | 278–317 | numbering.xml → `numId:ilvl` → `ul`/`ol` (`numFmt` bullet/none → ul, else ol). No `lvlOverride`, no `start` values |
| `parseDocumentRels` | 327–356 | rels → external hyperlinks map (`Type` ends `/hyperlink` + `TargetMode=External`) and image map (`Type` ends `/image`, path normalized under `word/`) |
| `parseRun` | 361–441 | run → inline HTML (detail §2.A) |
| `parseParagraph` | 446–594 | `w:p` → ParsedBlock (detail §2.B) |
| `parseTable` | 599–655 | `w:tbl` → `<table>` (detail §2.D) |
| `collectBodyElements` | 660–673 | body traversal (detail §2.E) |
| `blocksToHtml` | 678–707 | blocks → chapter HTML string (detail §2.F) |
| `isLikelyStandaloneHeading` | 709–728 | consumes `isBoldOnly`/`isCentered`/`isAllCaps` flags (splitting finding; just note flag correctness here) |
| `splitDocxBlocksIntoChapters` | 733–967 | out of scope (see rule 3); but note: pageBreak blocks are dropped by strategies at L841/L895/L923–936, and `pushSection` L828–833 emits `<h1>${escapeHtml(title)}</h1>` fallback |
| `parseDocxToBook` | 973–1290 | orchestration (detail §2.H/§2.I) |

`src\services\epub\htmlUtils.ts`:

| Symbol | Lines | Role |
|---|---|---|
| `calculateWordCount` | 9–24 | regex-strip tags + entities `&[a-zA-Z0-9#]+;`, count `\S+` tokens |
| `injectAssetUrls` | 164–235 | text/html re-parse; `img` src → `resolvePath(chapterFullPath, src)` → blob URL swap (+`data-original-src`); dark-color cleanup; returns `doc.body.innerHTML` (an HTML re-serialization — matters for §4) |
| `sanitizeXmlEntities` | 493–520 | named entities → numeric refs; keeps `amp/lt/gt/quot/apos` |
| `selfCloseVoidElements` | 525–531 | regex fallback self-closing |
| `normalizeHtmlForEpub3` | 582–770 | obsolete tag/attr cleanup (used inside wrapInXhtml) |
| `wrapInXhtml` | 777–881 | text/html parse → normalize → XMLSerializer → `sanitizeXmlEntities` → **well-formedness probe**: reparses as `application/xhtml+xml` and checks `parsererror` (L850–855); regex fallback path L861–881 |
| `escapeXml` | 917–924 | escapes `& < > "` and `'`→`&apos;` |

`src\services\epub\pathUtils.ts`: `resolvePath` L32–38 (handles `..` via `normalizePath` L4–18) — needed to verify image path math.

`src\services\epub\markdownImporter.ts`: `getDefaultMarkdownStyles` L516–624 — the shared CSS used by DOCX import (called at `docxImporter.ts` L1102). **Known defect to verify and report:** stray fragment at L589–590 (an orphan `padding: 0;` declaration and extra `}` immediately after the `pre code` rule closes). Check per CSS error-recovery rules whether subsequent rules (`hr`, `ul/ol`, `li`, `table`, `th/td`, `img`) still apply; browsers should ignore the junk, so expected severity = minor, but confirm and cite.

Call sites (context only): `src\context\EpubContext.tsx` L1953, L2161, L3366 call `parseDocxToBook`.

---

## 2. Static trace steps

For each step: read the cited range, quote key lines verbatim into scratch notes, and answer the checks. Where a feature is listed as "dropped", the check is to **confirm the absence** by grepping the whole file for the construct's local name (e.g. `footnoteReference`) and showing zero handling — absence is the finding, so record the grep command + empty result in the report.

### A. Run-level: `parseRun` (L361–441)

1. **rPr formatting props** (L366–378): `w:b` (L367), `w:i` (L368), `w:u` with `val≠none` (L369–370), `w:strike` OR `w:dstrike` (L371), `w:vertAlign` (L372), `w:rStyle` val (L373), `w:rFonts` ascii/hAnsi (L374–375). Check `isToggleOn` semantics for `<w:b/>`, `<w:b w:val="false"/>`, `<w:b w:val="1"/>` (all three trace through L129–133). Check the monospace heuristic regex at L376–378 (extract it verbatim) against style ids containing "code" and fonts courier/consolas/monaco/menlo/jetbrains/fira code/monospace.
2. **Wrapping order** (L431–438): code → sup/sub → s → u → em → strong (bold outermost). Verify nesting is well-formed and that combined bold+italic+link produces `<strong><em>…` inside/around `<a>` correctly when the run sits in a hyperlink (cross-ref step B.4).
3. **Text children** (L384–389): `w:t` and `w:delText` → `textContent` → `escapeHtml`. Verify: XML-mode `DOMParser` preserves intra-`w:t` whitespace regardless of `xml:space` (grep confirms `xml:space` is never read — that's fine; record why: textContent already carries it). Verify a `w:t` whose text contains `<script>` or `&` ends up escaped exactly once (cross-ref §4).
4. **Breaks/tabs/hyphens** (L390–408): `w:br` (no type or non-page) → `<br />`; `w:br w:type="page"` → sets `hasPageBreak`, emits NOTHING inline (L392–393); `w:cr` → `<br />`; `w:tab` → four `&#160;` in HTML, single space in plain text (L401–403); `w:noBreakHyphen` → `-` (L404–406); `w:softHyphen` → `&#173;` (L407–408). Check each.
5. **Images in runs** (L409–423): `w:drawing` or `w:pict` direct children → find `a:blip` (`r:embed`/`r:link`) or `v:imagedata` (`r:id`) → rels.images → `mediaHrefByZipPath` → emits `<img src="../…" alt="…" />` (L421; extract template verbatim). **Checks:** (a) relId present but rels map misses it, or media zip entry missing (L1009–1010 `continue`) → the image is **silently dropped, no placeholder, no warning** — confirm and rate; (b) alt text from `docPr` `descr`/`title` (L419–420); (c) `mc:AlternateContent` wrapper (grep: absent) → a `w:drawing` nested inside `mc:Choice`/`mc:Fallback` is NOT a direct child of `w:r` → dropped; confirm by absence grep; (d) `w:txbxContent` inside `w:pict`/`w:drawing` (grep: absent) → textbox TEXT is dropped; only blip/imagedata is read.
6. **Not handled (confirm by grep, then record as dropped):** `w:fldSimple`/field results (page numbers, TOC fields, cross-refs), `w:sym` (symbol runs), `w:instrText`. These vanish without trace.

### B. Paragraph level: `parseParagraph` (L446–594)

1. **Style/heading resolution** (L453–462): `w:pStyle` → `resolveStyleSemantics`; direct `w:outlineLvl` in pPr overrides style-derived level (L457–462). Trace Heading1–6 via both outlineLvl and name/id regex (extract regex at L261–262 verbatim; note it accepts several languages and `H1`-style ids). Check Title/Subtitle → flags only (no special HTML here; HTML role happens in splitting/frontmatter L746–768).
2. **Alignment** (L464–465, L554–557): `w:jc` val `center`/`right`/`both` → inline `style="text-align: …"` (`both`→`justify`); `left`/absent → no attribute (relies on default CSS). Check `w:jc` values `distribute`, `thaiDistribute` → ignored (minor). Note shared CSS sets `p { text-align: justify }` and `h1..h6 { text-align: left }` (markdownImporter L552–556, L525–531) so defaults are CSS-driven, not markup.
3. **Spacing & indentation: confirm ABSENT.** Grep for `ind`, `spacing`, `firstLine`, `w:ind` handling → zero hits. `w:ind w:firstLine`, `w:spacing before/after/line` are silently dropped; manuscript indentation/line-spacing fidelity = lost (expected verdict: CONCERN/major-ish for formatted manuscripts, since no inline style is emitted at all). Record.
4. **Child iteration** (L491–531): ONLY direct `w:r` and `w:hyperlink` children of `w:p` are processed. **Confirm by absence grep + trace** that runs wrapped in `w:ins`, `w:del`, `w:smartTag`, `w:fldSimple`, `w:moveFrom`/`w:moveTo`, `mc:AlternateContent` are **skipped entirely** — i.e., in a tracked-changes document, inserted text is LOST and deleted text is lost too (`w:delText` handling at L386 is only reachable for runs that are direct children of `w:p`, which proper OOXML never emits). Rate severity: content loss on tracked-changes docs (uncommon for novel manuscripts, but real).
5. **Hyperlinks** (L509–530): `r:id` → rels.hyperlinks (external only); inner runs parsed normally; emits `<a href="${escapeHtml(targetUrl)}">…</a>` only when BOTH target and inner HTML exist (L525–529); otherwise link formatting is unwrapped silently. **Check:** target URL gets NO scheme validation (grep for `http`/`javascript` near L526) → a `javascript:` TargetMode=External rel passes through into `href` — flag as a concern (editor renders via innerHTML/contenteditable; see §4.4). Also: `w:hyperlink` with no `r:id` (internal anchors) → text kept, link dropped.
6. **Page-break flags** (L466, L486–487, L495–501): `w:pageBreakBefore` → `startsWithPageBreak`; run-level `w:br type=page` → start/end flags depending on preceding content. The break itself is never emitted into HTML (no `<div style="page-break-after">` etc.) — breaks exist only as chapter-split signals (cross-ref splitting finding). Confirm and note.
7. **Scene breaks / rules** (L541–552): empty paragraph with `w:pBdr/w:bottom` OR text matching `SCENE_BREAK_PATTERN` (extract pattern verbatim, L68) → `html: '<hr />'`. Check patterns like `* * *`, `— — —`, `###`, `• • •` trace correctly through `trimmedText` (L533 collapses whitespace first).
8. **Flags for splitting heuristics** (L488–489, L502–506, L572–585): `isBoldOnly` = sawTextRun && every text run bold; `isAllCaps` (L572–575) = non-empty, contains an uppercase letter, equals its uppercase; `isCentered` = jc center. Spot-check a bold-only paragraph and an ALL-CAPS line. (Correctness feeding the splitting finding.)
9. **Blockquote** (L565–566): quote-ish style → `<blockquote><p>…</p></blockquote>`. Note `resolveStyleSemantics` L252 uses substring `includes('quote')` — a style named e.g. "QuoteChat" matches; false positives possible (minor, note only).
10. **Assembly** (L559–570): heading → `<hN>`; list item → `<li>` (no ul/ol here — done in blocksToHtml); plain → `<p>`; empty content → `html: ''` (blank paragraphs vanish later, §2.F).

### C. Lists: `parseNumberingMap` (L278–317) + list plumbing

1. Trace numbering.xml shape: `w:abstractNum w:abstractNumId` → `w:lvl w:ilvl` → `w:numFmt w:val`; `w:num w:numId` → `w:abstractNumId w:val`. Confirm `bullet`/`none` → `ul`, everything else (`decimal`, `lowerLetter`, `upperRoman`, …) → `ol` (L297).
2. **ul/ol decision fallback** (L478): `numberingMap.get(numId:ilvl) || get(numId:0) || 'ul'` — if numbering.xml is missing/malformed/numId absent, **every list becomes `<ul>`** (numbered lists silently become bullets). Confirm and rate (CONCERN).
3. **Nesting: CONFIRM FLAT.** `listLevel` is recorded (L479) but `blocksToHtml` (L689–700) groups only by `listType` and emits a single flat `<ul>`/`<ol>` — no nested `<ul>`/`<ol>`, no `style="margin-left"` or padding by level. Trace a 3-level list → expect flat. Rate: major fidelity loss for nested lists (common in outlines, less so in prose).
4. **Grouping edges** (L689–700): ul-run then ol-run → two separate lists (OK); a non-list paragraph between two same-type runs → two lists (HTML numbering restarts — matches Word restart; note `lvlOverride`/`start` from numbering.xml is never read, so a Word list explicitly starting at 5 renders from 1 — minor).
5. `w:numPr` is ignored when the paragraph is a heading (L474) — heading-with-numbering edge case; note only.

### D. Tables: `parseTable` (L599–655)

1. Simple grid: direct `w:tr` children (L606) → `<tr>`; direct `w:tc` children (L619) → `<td>`/`<th>`; header row = `w:trPr/w:tblHeader` OR first row when >1 row (L617) → `<thead>` with `<th>` (L634–643); body → `<tbody>` (L645–647). Empty cell → `&#160;` placeholder (L629). Cell content = direct `w:p` children parsed via `parseParagraph` (L623–624) — so formatting inside cells (bold, links, images) works.
2. **Merged cells: CONFIRM IGNORED.** Grep `gridSpan`, `vMerge` → zero hits. A horizontally merged cell yields ONE `<td>` for a span of N grid columns → subsequent cells in that row shift left (row shorter than header); a vertically merged continuation cell renders as a separate (usually empty → `&#160;`) cell, duplicating the column. No `colspan`/`rowspan` ever emitted. Trace a 2×2 table with one gridSpan=2 and rate (CONCERN — structural distortion, not crash).
3. **Nested tables: CONFIRM DROPPED.** `childElements(tcEl, 'p')` (L623) skips a nested `w:tbl` inside `w:tc` → its content is lost entirely. Confirm + rate.
4. Also dropped (confirm): `w:tblGrid` (no `<colgroup>`/widths), `w:tblCaption`/`w:tcPr` widths/shading/borders, `w:tblPr` alignment. All cosmetic → minor unless content loss (nested tables).
5. Empty table (0 rows) → `{kind:'table', html:''}` (L607–609) → dropped by blocksToHtml. Fine.

### E. Body traversal: `collectBodyElements` (L660–673) + orchestration

1. Order preservation: iterates `w:body` children in document order; keeps `w:p`/`w:tbl`; recurses into `w:sdt` → `w:sdtContent` (L665–669) — content-document-tagged paragraphs/tables ARE included. Verify order of a mixed [p, tbl, sdt(p), p] body.
2. Everything else at body level is dropped: `w:sectPr` (desired — confirm it's the last body child and ignored), body-level `w:bookmarkStart`/`w:bookmarkEnd` (clean drop, no text), `w:commentRangeStart/End`, `w:footnoteReference`-bearing content is inside runs anyway (see F below).
3. **Footnotes/endnotes: CONFIRM DROPPED.** Grep `footnote`, `endnote` → zero hits; no `word/footnotes.xml`/`endnotes.xml` are read in `parseDocxToBook` (L984–990 reads only document/styles/numbering/rels/core). `w:footnoteReference` inside a run matches no branch in parseRun's child loop (L384–425) → silently vanishes; footnote BODY text never appears. For a novel app this is usually acceptable-to-desirable, but silently dropping is a fidelity fact: rate per rubric (expected: major-if-present / acceptable-for-scope; the report should state the rubric reasoning explicitly).
4. `parseDocxToBook` L1046–1064: `parsererror` → throw (L1049–1051); missing `w:body` → throw (L1053–1056); `w:tbl` → parseTable, else parseParagraph (L1059–1064) — note ANY non-`tbl` element that slipped through collectBodyElements would go to parseParagraph, but collectBodyElements guarantees only p/tbl. Confirm.

### F. Assembly: `blocksToHtml` (L678–707) + chapter content pipeline

1. Blocks with empty `html` are skipped (L684–687) → **consecutive blank paragraphs collapse to nothing** (no `<p>&#160;</p>`). Consequence: intentional blank-line separators (poetry stanza breaks, verse) are lost; paragraph semantics otherwise carried by `<p>`. Rate: minor-to-major depending on manuscript style; state both sides.
2. Join policy: `out.join('\n')` (L706) — single newlines between blocks; no blank-line policy; HTML rendering collapses these anyway, so output whitespace is display-neutral except inside `<pre>`-less content. Confirm nothing emits raw newlines inside text runs (escapeHtml doesn't touch `\n`; a literal newline in `w:t` stays a literal newline — fine).
3. `<hr />` from scene breaks passes through as a plain block (L702).
4. Chapter content dual-track (L1140–1148): `editableContent = injectAssetUrls(section.html, fullPath, assets)` (blob URLs, `data-original-src` added) stored as `chapter.content`; `originalXhtml = wrapInXhtml(section.html, …)` (relative `../Images/…` paths) stored as `chapter.originalXhtml` and written to `rawFiles` (L1178). Verify both consume the SAME `section.html` and that `wordCount` (L1148) is computed on `editableContent` (note: `&#160;` entity → stripped by calculateWordCount's entity regex at htmlUtils L20 → tab-only "words" don't inflate counts; verify).

### G. Styles: `parseStylesMap` / `resolveStyleSemantics` (L194–273)

1. Trace a basedOn chain: `MyHeading` basedOn `Heading1` with outlineLvl on the parent → level resolves through the chain (L242–270). Cycle guard (`visited`) — confirm no infinite loop on A→B→A.
2. Confirm limits (all "silently dropped", grep to confirm): `w:docDefaults`/default run properties (fonts, sizes) → no font/size/color fidelity at all; character styles (`w:rStyle`) only matter via the code/monospace heuristic (L373–378); paragraph styles' `jc`/`ind`/`spacing` inherited via basedOn are NOT resolved (only outlineLvl/name-based semantics are) — a style that inherits `jc=center` from its parent won't be centered. Rate each.
3. Title style without outlineLvl → renders as plain `<p>` but is consumed as book title in frontmatter stripping (L746–748) — i.e., title text removed from chapters by design; note the interaction, verdict lives in splitting finding.

### H. Images & rels: `parseDocumentRels` (L327–356) + extraction (L997–1044)

1. Rels filtering: hyperlinks require `TargetMode=External` (L345) — internal anchors excluded (matches B.5); images: any `…/image` type (L347–348).
2. Extraction loop (L1004–1044): iterates **all** image rels even if never referenced in document.xml (unreferenced media bloats the book — note); dedupe via `seenMediaPaths` (L1006–1007); missing zip entry → `continue` (L1009–1010); filename sanitized `[^a-zA-Z0-9._-]`→`_` (L1014); ext lowercased, MIME from map with `image/png` fallback (L1015–1016) → **EMF/WMF images (common Word clipart) get labeled `image/png` with EMF bytes** → broken in readers; not in MIME_BY_EXT at all. Rate (CONCERN for docs containing them).
3. Path math: href = `Images/${n}_${safeName}` under `OEBPS/` (L1017–1018); run emits `../${assetHref}` (L421); chapter at `OEBPS/Text/chapterN.xhtml` (L1143–1144); `injectAssetUrls` resolves `../Images/…` against chapter path via `resolvePath` (pathUtils L32–38) → `OEBPS/Images/…` = `asset.fullPath` → blob swap. Trace the full round trip; confirm the exported `originalXhtml` keeps `../Images/…` which is correct relative to `Text/`.
4. `restoreAssetUrls` (htmlUtils L240–278) — verify contract only (used on edit/save paths, other findings); just confirm docx-produced `data-original-src`/relative hrefs are compatible.

### I. Escaping & well-formedness (detailed in §4)

### J. Helpers contracts

1. `escapeXml` (htmlUtils L917–924): escapes `& < > "` + `'`→`&apos;`. Used for OPF/nav/NCX (docxImporter L1197, L1207–1222, L1229–1250) — outside content fidelity; just confirm chapter titles/hrefs there are escaped (they are; cite).
2. `wrapInXhtml` (L777–881): see §4.1.
3. `injectAssetUrls` (L164–235): see §4.2.
4. `calculateWordCount` (L9–24): tags stripped by regex; entities `&[a-zA-Z0-9#]+;` replaced by space — verify `&#160;` runs and `&amp;` don't create phantom words; a word containing an escaped apostrophe (`it&#39;s` → `it` + `s`? NO — `&#39;` matches the entity regex → `it s`?? trace carefully: `it&#39;s` → regex removes `&#39;` → `it s` → 2 tokens vs 1 real word). Confirm whether apostrophe-contractions inflate word counts (minor accuracy note; report under fidelity-of-metrics footnote).

---

## 3. Feature-fidelity matrix (fill verdict + notes columns; pre-populated from verified code)

Copy this table into the report. "Expected output" is the hand-trace prediction; your job is to verify it and grade it. Verdict scale in §6.

| # | Feature | DOCX XML construct | Code location (verify!) | Expected output | Verdict | Notes |
|---|---|---|---|---|---|---|
| 1 | Bold | `<w:rPr><w:b/>` | parseRun L367, L438 | `<strong>` | | |
| 2 | Italic | `<w:i/>` | L368, L437 | `<em>` | | |
| 3 | Underline | `<w:u w:val="single"/>` | L369–370, L436 | `<u>`; `val="none"` → nothing | | |
| 4 | Strikethrough | `<w:strike/>` / `<w:dstrike/>` | L371, L435 | `<s>` | | |
| 5 | Superscript | `<w:vertAlign w:val="superscript"/>` | L372, L433 | `<sup>` | | |
| 6 | Subscript | `<w:vertAlign w:val="subscript"/>` | L372, L434 | `<sub>` | | |
| 7 | Monospace/code | rStyle contains "code" or mono font | L373–378, L432 | `<code>` | | |
| 8 | Hyperlink (external) | `<w:hyperlink r:id>` + rels External | L509–530, L345 | `<a href>` only if target found; NO scheme validation | | |
| 9 | Hyperlink (internal/anchor) | `w:hyperlink` w/o r:id | L511, L525–529 | text kept, `<a>` dropped | | |
| 10 | Tab | `<w:tab/>` | L401–403 | 4×`&#160;` in HTML, 1 space in text | | |
| 11 | Line break | `<w:br/>` | L390–397 | `<br />` | | |
| 12 | Page break (run) | `<w:br w:type="page"/>` | L392–393 | nothing inline; split flag only | | |
| 13 | Page break before | `<w:pageBreakBefore/>` | L466 | nothing emitted; flag only | | |
| 14 | Carriage return | `<w:cr/>` | L398–400 | `<br />` | | |
| 15 | Alignment center/right/justify | `<w:jc w:val="center\|right\|both"/>` | L464–465, L554–557 | inline `text-align` style | | |
| 16 | Alignment left | `<w:jc w:val="left"/>` | L554–557 | no attr (CSS default) | | |
| 17 | First-line indent | `<w:ind w:firstLine="…"/>` | ABSENT (grep) | dropped | | |
| 18 | Spacing before/after/line | `<w:spacing …/>` | ABSENT (grep) | dropped | | |
| 19 | Heading 1–6 | pStyle HeadingN or outlineLvl | L256–267, L457–462, L561–562 | `<h1>`–`<h6>` | | |
| 20 | Title / Subtitle style | pStyle Title/Subtitle | L248–251 | flags only; consumed as frontmatter (L746–768) | | |
| 21 | Quote/Block Text style | name includes "quote"/"block text" | L252–253, L565–566 | `<blockquote><p>` | | |
| 22 | Bullet list | numPr + numFmt=bullet | L297, L471–481, L564, L689–700 | `<ul><li>` flat | | |
| 23 | Numbered list | numPr + numFmt=decimal etc. | same | `<ol><li>` flat; **numbering.xml missing → defaults to `<ul>`** (L478) | | |
| 24 | Nested lists | numPr ilvl 1+ | listLevel L479 unused in L689–700 | FLAT — nesting lost | | |
| 25 | List numbering restart | lvlOverride / start | ABSENT | always starts at 1 | | |
| 26 | Table (simple) | w:tbl/tr/tc | L599–655 | `<table>`+thead/tbody+th/td; first row auto-header (L617) | | |
| 27 | Table merged cells | gridSpan / vMerge | ABSENT (grep) | no colspan/rowspan; columns shift | | |
| 28 | Nested table | w:tbl in w:tc | L623 (p-only) | DROPPED | | |
| 29 | Table caption/grid | tblCaption / tblGrid | ABSENT | dropped | | |
| 30 | Empty table cell | tc with no text | L629 | `&#160;` placeholder | | |
| 31 | Inline image (drawing) | w:drawing → a:blip r:embed | L409–423, L997–1044 | `<img src="../Images/n_name" alt>` + blob injection | | |
| 32 | Inline image (VML) | w:pict → v:imagedata r:id | L411–414 | same | | |
| 33 | Missing/broken image rel | r:embed w/o rel or zip entry | L415–423, L1009–1010 | SILENTLY DROPPED, no placeholder | | |
| 34 | Image in AlternateContent | mc:AlternateContent>w:drawing | ABSENT (grep) | DROPPED | | |
| 35 | EMF/WMF image | rel type image, .emf/.wmf | MIME fallback L1016 | mislabeled `image/png` | | |
| 36 | Unreferenced image rel | rel w/o drawing ref | L1005 | still extracted (bloat) | | |
| 37 | Special chars `& < > " '` | text in w:t | escapeHtml L78–85 | single-escaped entities; trace no double-escape via wrapInXhtml/injectAssetUrls | | |
| 38 | Emoji / non-BMP | astral chars in w:t | escapeHtml passthrough; encoder L1103 | raw UTF-8/UTF-16 preserved; verify surrogate pairs intact | | |
| 39 | Whitespace preservation | xml:space="preserve" | not read; XML DOM keeps text | intra-paragraph whitespace preserved in HTML; `text` field collapsed (L533) | | |
| 40 | Consecutive blank paragraphs | empty w:p ×N | L560 (html=''), L684–687 | collapsed to nothing | | |
| 41 | sectPr | w:sectPr in body | collectBodyElements L662–663 | dropped (desired) | | |
| 42 | Footnotes/endnotes | w:footnoteReference, footnotes.xml | ABSENT (grep) | references AND footnote bodies dropped | | |
| 43 | Textboxes | w:txbxContent | ABSENT (grep) | text DROPPED | | |
| 44 | Comments | commentRangeStart etc. | ABSENT | dropped (desired; confirm no text loss) | | |
| 45 | Bookmarks | w:bookmarkStart/End | L662–663, L491–493 | dropped cleanly, no artifacts | | |
| 46 | Tracked changes | runs inside w:ins / w:del | L491–531 (r/hyperlink only) | runs inside wrappers SKIPPED → inserted text LOST | | |
| 47 | Fields | w:fldSimple, instrText | ABSENT | field results dropped | | |
| 48 | Scene break text / bottom-border rule | `* * *` etc. / pBdr bottom | L541–552 | `<hr />` | | |
| 49 | Soft hyphen / no-break hyphen | w:softHyphen / w:noBreakHyphen | L404–408 | `&#173;` / `-` | | |
| 50 | Deleted text (direct run) | w:delText as direct r child | L386–389 | kept as normal text (only reachable outside w:del) | | |
| 51 | Shared CSS defect | — | markdownImporter L589–590 | stray `padding: 0; }` fragment; verify parse resilience | | |
| 52 | javascript: href | External rel Target=`javascript:…` | L526 (no validation) | passes through into href | | |

---

## 4. HTML well-formedness analysis (dedicated report section)

1. **Escape application points (trace each, cite line):** text nodes — `escapeHtml` at parseRun L389; `href` — L526; `img src`/`alt` — L421; chapter-title fallbacks — L831, L904, L962; OPF/nav/NCX via `escapeXml` (htmlUtils L917–924) — L1197, L1207–1222, L1229–1250. All interpolations into attributes go through an escaping function; `alignStyle` (L554–557) interpolates only from a fixed whitelist (`center|right|justify`) — no injection there. Verify by inspection that NO other string interpolation carries source-derived data unescaped.
2. **Double-escape / decode analysis:** `escapeHtml` output is re-parsed by `wrapInXhtml` (text/html parse at L792–802 decodes entities; XMLSerializer re-encodes → net single escape) and by `injectAssetUrls` (L172, returns `body.innerHTML`). Trace `A & B <script>` and `it's "quoted"` through BOTH paths and confirm output is singly-escaped and parseable. Note `&#39;` in text survives as `'` after innerHTML re-serialization (valid). Confirm `sanitizeXmlEntities` (L845) is a no-op for docx-origin content (only the 5 XML entities + numeric refs are ever produced by docxImporter).
3. **Tag balance / void elements:** all generated void tags are already self-closed (`<br />` L396, `<hr />` L550, `<img … />` L421); `wrapInXhtml`'s HTML parse + XML serialize guarantees balance for anything else; final `application/xhtml+xml` probe (L850–855) catches residual malformation and logs a warning + falls back. In a static audit, confirm there is no code path that writes `chapter.content`/`originalXhtml` WITHOUT one of these two normalizations.
4. **Residual risks to record:** (a) unvalidated hyperlink schemes (§3 row 52) — `javascript:`/`data:` hrefs reach the editor; (b) if `wrapInXhtml`'s DOM path fails, the regex fallback (L861–881) relies on `selfCloseVoidElements` + `sanitizeXmlEntities` only — assess whether docx output could ever need it (it can't easily, since parseRun output is already balanced); (c) `calculateWordCount` entity regex splitting contractions (step J.4) — metrics, not markup.
5. **XHTML contract:** confirm produced chapter XHTML has `<?xml …?>` + `<!DOCTYPE html>` + xmlns attributes (L847, L794) and that `../Styles/style.css` link (L1147) is correct relative to `OEBPS/Text/`.

---

## 5. Optional dynamic probe (best-effort; skip cleanly if offline)

Goal: execute `parseDocxToBook` on a synthetic .docx and diff actual HTML against your hand-predicted matrix outputs. Everything lives in `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\`.

1. `cd` to scratch; try `npm install jsdom esbuild jszip` (registry access check first, e.g. `npm ping` with short timeout). **If network unavailable: SKIP the whole section, write one line in the report ("dynamic probe skipped — offline; static trace only") and continue.** Never install into the repo.
2. Build a bundlable entry in scratch that imports `C:\Projects\Chronicle\src\services\epub\docxImporter.ts` (esbuild handles TS type-elision + bundles `htmlUtils`, `pathUtils`, `epubExporter`, `markdownImporter`, `types/project`). If esbuild install fails, fall back to the repo's `rolldown` via a scratch script (`node_modules\.bin\rolldown` or its JS API) — do not modify repo files; bundle output goes to scratch only.
3. Polyfills for Node: `globalThis.DOMParser`, `globalThis.XMLSerializer`, `globalThis.document` (from a `new JSDOM('<!doctype html><html><body></body></html>')`), `URL.createObjectURL = () => 'blob:mock/' + counter` (+`revokeObjectURL` no-op) — required because `parseDocxToBook` L1025–1026 uses `Blob` (Node 22 has global Blob) and `URL.createObjectURL` (jsdom does not implement it).
4. Synthetic document: construct the ZIP with jszip in the same script — `word/document.xml` exercising rows 1–12, 15, 19, 22–24, 26, 31, 37–40, 42–48 of the matrix (bold+italic run, sup/sub, external hyperlink, tab, br, cr, centered+justified paragraphs, Heading1 + Title styles, bullet list, decimal list, nested-ilvl list, simple table, table with gridSpan, one w:drawing with `r:embed` → `word/media/image1.png` (embed a 1×1 PNG byte sequence), one drawing with a DANGLING r:embed, text `A & B <C> "Q" 'R' 🎉`, three consecutive empty paragraphs, a footnoteReference, a scene-break `* * *`, an ALL-CAPS bold line after a page break); plus `word/styles.xml` (Heading1/Title with outlineLvl, a basedOn chain), `word/numbering.xml` (bullet + decimal abstractNums), `word/_rels/document.xml.rels` (external hyperlink rel, two image rels, one dangling id left unrel'd), minimal `docProps/core.xml`, and `[Content_Types].xml` (not strictly needed by this importer — confirm).
5. Run `parseDocxToBook(zipBytes, 'audit.docx')`; dump `book.chapters[*].content`, `book.chapters[*].originalXhtml`, `book.assets`, manifest keys, and rawFiles list to scratch JSON.
6. Diff each matrix row's actual output against the pre-populated "Expected output" column; paste actual snippets (trimmed) into the report as evidence. Known Node gotchas to handle, not report as importer bugs: `DOMParser` in jsdom parses `application/xml` fine; `console.warn` noise from wrapInXhtml fallback is expected if any.
7. If the probe reveals a mismatch with the static trace, re-read the code (rule 2) before concluding — the trace, not the probe, is ground truth for line cites; the probe is corroboration.

---

## 6. Verdict rubric (use per feature area AND per matrix row)

- **PASS** — construct handled, output matches expectation, well-formed, no content loss.
- **PASS-WITH-CONCERNS** — works, but with documented caveats (e.g. flat nested lists, default-`ul` fallback, cosmetic style drops like indent/spacing when the app's CSS intentionally re-styles everything).
- **FAIL** — content loss (text/images silently dropped), malformed HTML escaping the normalizers, or broken downstream consumption.
- Severity: **critical** = content loss or malformed HTML that breaks downstream editors/export; **major** = feature silently dropped (footnotes, tracked-changes insertions, nested-table content, textbox text) or structural fidelity loss (merged-cell column shift, flat lists, numbered→bullet fallback); **minor** = cosmetic (indent/spacing dropped, tab width fixed at 4 nbsp, caption/grid dropped, CSS fragment defect, word-count contraction quirk).
- Per-area rollup verdicts for the report's Verdict section: Run formatting; Paragraph structure; Lists; Tables; Images; Styles; Escaping/well-formedness; Dropped-by-design constructs (sectPr/comments/bookmarks).

## 7. Report structure — `.pipeline\reports\docx-content-fidelity.md`

1. **Scope** — body-content fidelity of DOCX→HTML in `docxImporter.ts`/`htmlUtils.ts` @ `fd1de43`; explicit exclusions (splitting strategies, packaging, entry points, robustness) with cross-refs to sibling findings.
2. **Method** — static line-by-line trace (steps §2.A–§2.J), grep-confirmed absence checks, optional dynamic probe result (or skip note).
3. **Feature-fidelity matrix** — the §3 table, fully filled (verdict + notes columns), rows may be added.
4. **Detailed traces** — one subsection per noteworthy item (expected candidates: merged cells, flat nested lists, ul fallback, tracked-changes loss, footnote drop, missing-image silent drop, EMF mime, hyperlink scheme, blank-paragraph collapse, CSS fragment).
5. **HTML well-formedness analysis** — §4 findings with escape-point citations and the double-escape trace results.
6. **Issues** — numbered list; each with severity (per §6), `file:line` evidence (verbatim line quoted per rule 2), and a one-line downstream impact.
7. **Verdict on content fidelity** — per-area rollups + overall (PASS / PASS-WITH-CONCERNS / FAIL) with 3–5 sentence justification.
8. **Notes** — things deliberately not flagged (design choices consistent with a novel-writing app), probe limitations, anything a future fixer should know.

## 8. Definition of done

- Report exists at `.pipeline\reports\docx-content-fidelity.md` with all 8 sections.
- Every matrix row has a verdict; every issue has verbatim-cited `file:line` evidence.
- Zero files outside `.pipeline\reports\` and the scratch dir were touched (`git status` clean except nothing; do not run any mutating git command).
- No application code was modified, ever.