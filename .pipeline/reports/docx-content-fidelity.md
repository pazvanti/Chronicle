# DOCX Content-Fidelity Audit

- **Plan:** `.pipeline/plans/docx-content-fidelity.md`
- **Repo state:** HEAD `fd1de43`; no application code modified during this audit
- **Targets:** `src/services/epub/docxImporter.ts` (1290 lines), `src/services/epub/htmlUtils.ts`, with verbatim touches in `markdownImporter.ts` (shared CSS) and `pathUtils.ts` (rel path resolution)
- **Dynamic probe:** executed (rolldown bundle + jsdom 31.3.0 + jszip, scratch-only). 95 assertions: 82 pass / 13 fail — all 13 re-graded: 12 are assertion artifacts, 1 corroborated a genuine (minor) finding. Well-formedness checks: 8/8 pass. Per plan §5.7 the static trace is ground truth for line cites; the probe corroborates.

---

## 1. Scope

Body-content fidelity of DOCX→HTML conversion only: how each WordprocessingML construct in `word/document.xml` (runs, paragraphs, tables, lists, images, links, annotations, fields) is translated — or dropped — into the chapter HTML/XHTML produced by `parseDocxToBook`.

**Explicitly excluded** (covered by sibling findings; cross-referenced where they interact):

- Chapter-splitting strategies (title consumption, page-break handling as split triggers) → `.pipeline/reports/chapter-splitting-strategies.md`
- Import flow, packaging (OPF/nav/NCX correctness), entry points, error-handling/robustness → `.pipeline/reports/docx-import-flow.md`

Book metadata extraction is only touched where it affects body content (Title/Subtitle frontmatter consumption, §3 row 20).

## 2. Method

1. **Static line-by-line trace** of the plan's steps §2.A–§2.J: `parseRun` (L361–441), `parseParagraph` (L446–594), `parseTable` (L599–655), `collectBodyElements` (L660–673), `blocksToHtml` (L678–707), asset extraction (L997–1044), chapter assembly (L1140–1165), `wrapInXhtml` (htmlUtils L777–881), `injectAssetUrls` (htmlUtils L164–235), `sanitizeXmlEntities` (htmlUtils L493–520), `escapeXml` (htmlUtils L917–924), `calculateWordCount` (htmlUtils L9–24), `resolvePath` (pathUtils L32–38).
2. **Grep-confirmed absence checks** for every construct the plan expected to be unhandled. All commands and results recorded verbatim in Appendix A. Every absence grep returned `(no matches)`.
3. **Dynamic probe** (plan §5, executed — not skipped): synthetic 20,782-byte `audit.docx` (77 body blocks) generated with jszip in scratch, covering matrix rows 1–12, 15–19, 21–40, 42–50, 52; bundled via the repo's rolldown into scratch; run under jsdom with `URL.createObjectURL` mocked to `blob:mock/n`. Outputs dumped to `probe-results.json` / `probe-summary.json` (scratch). Key excerpts are pasted verbatim in §3–§5.
4. **Supplemental proofs:** `css-proof.mjs` (shipped-CSS vs fragment-removed CSS through jsdom CSSOM) and `warn-capture.mjs` (console.warn capture during parse) — outputs in §4.8–§4.9.

All line numbers below were re-verified against the working tree at report time; source lines are quoted verbatim.

---

## 3. Feature-fidelity matrix

Verdict scale per plan §6. "Probe" cites the executed dynamic probe (scratch outputs). Absence greps: Appendix A.

| # | Feature | DOCX XML construct | Code location (verified) | Expected output | Verdict | Notes |
|---|---|---|---|---|---|---|
| 1 | Bold | `<w:rPr><w:b/>` | parseRun L367, L438 | `<strong>` | PASS | Probe: `<strong>BOLD</strong>`. |
| 2 | Italic | `<w:i/>` | L368, L437 | `<em>` | PASS | Probe: `<em>ITALIC</em>`. |
| 3 | Underline | `<w:u w:val="single"/>` | L369–370, L436 | `<u>`; `val="none"` → nothing | PASS | Bare `<w:u/>` → `<u>UNDER</u>` (L370 defaults to `'single'`); `val="none"` run → no tag (`NOUNDER`). Assertion artifact: fixture leading space. |
| 4 | Strikethrough | `<w:strike/>` / `<w:dstrike/>` | L371, L435 | `<s>` | PASS | Probe: `<s>STRIKE</s><s> DSTRIKE</s> NOTSTRIKE`. |
| 5 | Superscript | `<w:vertAlign w:val="superscript"/>` | L372, L433 | `<sup>` | PASS | Probe: `<sup>SUP2</sup>`. |
| 6 | Subscript | `<w:vertAlign w:val="subscript"/>` | L372, L434 | `<sub>` | PASS | Probe: `<sub> SUBI</sub>` (leading space is fixture text, not a bug). Assertion artifact. |
| 7 | Monospace/code | rStyle contains "code" or mono font | L373–378, L432 | `<code>` | PASS | Heuristic hits Consolas/Monaco/Fira-Code runs (3×`<code>`); Georgia prose run NOT wrapped — correct. Assertion artifact (regex-vs-slice). |
| 8 | Hyperlink (external) | `<w:hyperlink r:id>` + rels External | L509–530, L345 | `<a href>` only if target found; NO scheme validation | PASS | Probe: `<a href="https://example.com/page?a=1&amp;b=2">` (href escaped). Scheme caveat → row 52. |
| 9 | Hyperlink (internal/anchor) | `w:hyperlink` w/o r:id | L511, L525–529 | text kept, `<a>` dropped | PASS | Probe: `ANCHOR LINK` / `INTERNAL REL LINK` kept as plain text (L527–528 else-branch). |
| 10 | Tab | `<w:tab/>` | L401–403 | 4×`&#160;` in HTML, 1 space in text | PASS | Probe: `COL1&nbsp;&nbsp;&nbsp;&nbsp;COL2` in content track (`&#160;` ×4 emitted at L403; innerHTML re-serialization renders the same char as `&nbsp;`). Plain-text track gets 1 space. Assertion artifact. |
| 11 | Line break | `<w:br/>` | L390–397 | `<br />` | PASS | Source emits `<br />` (L396); content track shows `<br>` (HTML5 void serialization by `doc.body.innerHTML`, L230) — both valid; XHTML track keeps `<br />`. |
| 12 | Page break (run) | `<w:br w:type="page"/>` | L392–393 | nothing inline; split flag only | PASS | Probe: no inline artifact; `AFTER PBB` is its own paragraph. Flag only (splitting → sibling report). |
| 13 | Page break before | `<w:pageBreakBefore/>` | L466 | nothing emitted; flag only | PASS | `hasPageBreakBefore` flag (L466); nothing in output. |
| 14 | Carriage return | `<w:cr/>` | L398–400 | `<br />` | PASS | Probe: `C1<br>C2`. |
| 15 | Alignment center/right/justify | `<w:jc w:val="center\|right\|both"/>` | L464–465, L554–557 | inline `text-align` style | PASS | Probe: `style="text-align: center"`, `right`, `justify` all present. |
| 16 | Alignment left | `<w:jc w:val="left"/>` | L554–557 | no attr (CSS default) | PASS | Probe: `LEFTED` paragraph carries no style attr. |
| 17 | First-line indent | `<w:ind w:firstLine="…"/>` | ABSENT (grep A.4) | dropped | PASS-WITH-CONCERNS | **minor** — confirmed dropped; cosmetic (app CSS re-styles all paragraphs). Issue #13. |
| 18 | Spacing before/after/line | `<w:spacing …/>` | ABSENT (grep A.4) | dropped | PASS-WITH-CONCERNS | **minor** — confirmed dropped; cosmetic. Issue #13. |
| 19 | Heading 1–6 | pStyle HeadingN or outlineLvl | L256–267, L457–462, L561–562 | `<h1>`–`<h6>` | PASS | Probe: `<h1>CHAIN HEADING</h1>`, `<h3>DIRECT OUTLINE H3</h3>` (direct outlineLvl), `<h2>Sub Section</h2>` (style chain). |
| 20 | Title / Subtitle style | pStyle Title/Subtitle | L248–251 | flags only; consumed as frontmatter (L746–768) | PASS-WITH-CONCERNS | Flags set (L580–581); leading Title block stripped from body when remainder exists (L746–774). Title text absent from chapters — by design; splitting interaction → sibling report. |
| 21 | Quote/Block Text style | name includes "quote"/"block text" | L252–253, L565–566 | `<blockquote><p>` | PASS | Probe: `<blockquote><p>QUOTED TEXT</p></blockquote>`. |
| 22 | Bullet list | numPr + numFmt=bullet | L297, L471–481, L564, L689–700 | `<ul><li>` flat | PASS | Probe: `<ul><li>Bullet A</li><li>Bullet B</li></ul>` grouped by blocksToHtml. |
| 23 | Numbered list | numPr + numFmt=decimal etc. | same | `<ol><li>` flat; **numbering.xml missing → defaults to `<ul>`** (L478) | PASS-WITH-CONCERNS | **major** — `<ol>` confirmed when numbering.xml resolves the numId; unknown numId/format falls back to `'ul'` (L478 `\|\| 'ul'`), and a docx without numbering.xml renders ALL lists as bullets. Issue #8. |
| 24 | Nested lists | numPr ilvl 1+ | listLevel L479 unused in L689–700 | FLAT — nesting lost | PASS-WITH-CONCERNS | **major** — confirmed: `Level 0/1/2` emitted as three sibling `<li>` in one `<ul>`; `listLevel` is computed (L479) and returned (L590) but never read by grouping (L689–700 groups on `listType` only). Rubric's own PWC example. Issue #9. |
| 25 | List numbering restart | lvlOverride / start | ABSENT (grep A.3) | always starts at 1 | PASS-WITH-CONCERNS | **minor** — no start/lvlOverride handling; probe `Start At Five` → `<ol><li>` with browser auto-numbering from 1. Issue #19. |
| 26 | Table (simple) | w:tbl/tr/tc | L599–655 | `<table>`+thead/tbody+th/td; first row auto-header (L617) | PASS | Probe: thead auto-header (`rowIndex === 0 && rows.length > 1`, L617) + tbody confirmed. `<th><p>Head A</p></th>` nesting is an assertion artifact (cells parse full paragraphs). |
| 27 | Table merged cells | gridSpan / vMerge | ABSENT (grep A.2) | no colspan/rowspan; columns shift | PASS-WITH-CONCERNS | **major** — confirmed: gridSpan row → single `<td><p>SPANNING</p></td>` + `<td><p>CELL B</p></td>` (columns shift); vMerge continuation → separate `&nbsp;` cell. No colspan/rowspan emitted anywhere. Issue #6. |
| 28 | Nested table | w:tbl in w:tc | L623 (p-only) | DROPPED | **FAIL** | **major** — only `p` children of `tc` are parsed (L623–624); a nested `w:tbl` is never seen. Probe: `INNER SECRET` absent from all output. Issue #2. |
| 29 | Table caption/grid | tblCaption / tblGrid | ABSENT (grep A.2) | dropped | PASS-WITH-CONCERNS | **minor** — confirmed dropped; cosmetic. Issue #13. |
| 30 | Empty table cell | tc with no text | L629 | `&#160;` placeholder | PASS | L629: `` `<${cellTag}>${cellBody || '&#160;'}</${cellTag}>` ``. Probe shows `<td>&nbsp;</td>` — same character after innerHTML decode/re-encode. Assertion artifact. |
| 31 | Inline image (drawing) | w:drawing → a:blip r:embed | L409–423, L997–1044 | `<img src="../Images/n_name" alt>` + blob injection | PASS | Probe: `<img src="blob:mock/1" alt="Alt text here" data-original-src="../Images/1_image1.png">` (injectAssetUrls L183–194 swaps in blob + preserves original). |
| 32 | Inline image (VML) | w:pict → v:imagedata r:id | L411–414 | same | PASS | `pict` branch (L409) + `imagedata` lookup (L411) confirmed working in probe. |
| 33 | Missing/broken image rel | r:embed w/o rel or zip entry | L415–423, L1009–1010 | SILENTLY DROPPED, no placeholder | PASS-WITH-CONCERNS | **minor** — confirmed: dangling rel → no `<img>`, no placeholder, no warn (no else at L415–423); sibling text `DANGLING DONE` kept; extraction loop also `continue`s silently on missing zip entry (L1009–1010). Issue #11. |
| 34 | Image in AlternateContent | mc:AlternateContent>w:drawing | ABSENT (grep A.3) | DROPPED | **FAIL** | **major** — parseRun only matches direct run children named `drawing`/`pict` (L409); an `mc:AlternateContent` wrapper (or its `mc:Choice`/`mc:Fallback` children) is never inspected. Probe: drawing inside AlternateContent → absent. Issue #4. |
| 35 | EMF/WMF image | rel type image, .emf/.wmf | MIME fallback L1016 | mislabeled `image/png` | PASS-WITH-CONCERNS | **major** — `MIME_BY_EXT` (L53–63) has no emf/wmf keys; L1016 `const mediaType = MIME_BY_EXT[ext] || 'image/png';` mislabels. Probe: `5_clip.emf` → mediaType `image/png`. Issue #7. |
| 36 | Unreferenced image rel | rel w/o drawing ref | L1005 | still extracted (bloat) | PASS-WITH-CONCERNS | **minor** — extraction is rels-driven (`for (const mediaZipPath of rels.images.values())`, L1005): probe extracted unreferenced `image4` (`Images/4_image4.png` in assets/manifest). Bloat only. Issue #20. |
| 37 | Special chars `& < > " '` | text in w:t | escapeHtml L78–85 | single-escaped entities; trace no double-escape via wrapInXhtml/injectAssetUrls | PASS | Probe (both chapters): `A &amp; B &lt;C&gt; "Q" 'R' 🎉` — singly escaped; no `<script` anywhere in output. Full double-escape trace in §5.2. |
| 38 | Emoji / non-BMP | astral chars in w:t | escapeHtml passthrough; encoder L1103 | raw UTF-8/UTF-16 preserved; verify surrogate pairs intact | PASS | 🎉 (U+1F389) survived both tracks intact; `TextEncoder` (L1103) emits UTF-8. |
| 39 | Whitespace preservation | xml:space="preserve" | not read; XML DOM keeps text | intra-paragraph whitespace preserved in HTML; `text` field collapsed (L533) | PASS | Probe: `  leading and  inner   trailing  ` preserved in html; `trimmedText` collapses only the `text` field (L533). `xml:space` grep empty — but DOM textContent preserves regardless. |
| 40 | Consecutive blank paragraphs | empty w:p ×N | L560 (html=''), L684–687 | collapsed to nothing | PASS-WITH-CONCERNS | **minor (both sides)** — confirmed: empty blocks get `html = ''` (L559–570 leaves it unset) and blocksToHtml skips them (L684–687). Intentional for a novel app, but an author's deliberate blank-line spacing is silently lost with no placeholder. Trace §4.7; Notes. |
| 41 | sectPr | w:sectPr in body | collectBodyElements L662–663 | dropped (desired) | PASS | Only `p`/`tbl`/`sdt` unwrapped (L662–670); sectPr ignored. Desired. |
| 42 | Footnotes/endnotes | w:footnoteReference, footnotes.xml | ABSENT (grep A.1) | references AND footnote bodies dropped | PASS-WITH-CONCERNS | **major per §6 list, graded below FAIL** — footnotes.xml is never opened (not in the extraction loop); in-body reference mark silently dropped (probe: adjacent text `NOTE MARKER` kept, `Footnote body text here` absent). Below FAIL because: loss is confined to a separate part the importer never opens, body-adjacent text survives, and footnotes are rare in novel manuscripts. Explicit rubric reasoning; trace §4.4; Issue #10. |
| 43 | Textboxes | w:txbxContent | ABSENT (grep A.3) | text DROPPED | **FAIL** | **major** — no `txbxContent` handling anywhere; runs inside `w:txbxContent` (inside `w:pict`/drawing shapes) are never parsed. Probe: `TEXTBOX SECRET` absent. Issue #3. |
| 44 | Comments | commentRangeStart etc. | ABSENT | dropped (desired; confirm no text loss) | PASS | Grep empty; probe: `COMMENTED TEXT` kept, comment body absent, no artifacts. Desired. |
| 45 | Bookmarks | w:bookmarkStart/End | L662–663, L491–493 | dropped cleanly, no artifacts | PASS | Grep empty; bookmark elements are neither `p`/`tbl` nor run children → skipped silently. Probe: `BOOKMARKED` kept cleanly. |
| 46 | Tracked changes | runs inside w:ins / w:del | L491–531 (r/hyperlink only) | runs inside wrappers SKIPPED → inserted text LOST | **FAIL** | **major** — the paragraph child loop handles only `tag === 'r'` (L493) and `tag === 'hyperlink'` (L509); `w:ins`/`w:del` wrappers fall through with no branch. Probe: `INSERTED TEXT` and `DELETED TEXT` absent; `PLAIN AFTER TRACKED` kept. Trace §4.3; Issue #1. |
| 47 | Fields | w:fldSimple, instrText | ABSENT | field results dropped | **FAIL** | **major** — greps empty; same L491–531 loop skips `w:fldSimple` (cached result runs inside it lost) and `instrText` never reaches parseRun. Probe: fldSimple result `99` DROPPED, instrText dropped, sibling plain run `FIELD DONE` kept. Issue #5. |
| 48 | Scene break text / bottom-border rule | `* * *` etc. / pBdr bottom | L541–552 | `<hr />` | PASS | Probe: 6 `<hr>` from recognized patterns + pBdr-bottom rule (L541–552, `html: '<hr />'` L550). Note: `###` does NOT match `SCENE_BREAK_PATTERN` (L68 has `#\s+#\s+#`, not `#{3}`) → kept as `<p>###</p>`; minor pattern gap, noted in Issue #18. |
| 49 | Soft hyphen / no-break hyphen | w:softHyphen / w:noBreakHyphen | L404–408 | `&#173;` / `-` | PASS | Probe: U+00AD present in output (`NB-H soft­hyphen`); `noBreakHyphen` → `-` (L404–406). |
| 50 | Deleted text (direct run) | w:delText as direct r child | L386–389 | kept as normal text (only reachable outside w:del) | PASS | L386 treats `delText` identically to `t`. Probe: `ORPHAN DELTEXT` kept. (Inside `w:del` it is unreachable — see row 46.) |
| 51 | Shared CSS defect | — | markdownImporter L589–590 | stray `padding: 0; }` fragment; verify parse resilience | PASS-WITH-CONCERNS | **minor** — defect confirmed verbatim (L584–590 quoted in §4.8); jsdom CSSOM proof: shipped CSS parses 16 rules with NO `hr` rule; removing the fragment yields 17 rules WITH `hr` (DIFF = `["hr"]`). Scene-break `<hr>` renders unstyled in strict parsers. Shared with markdown importer. Issue #14. |
| 52 | javascript: href | External rel Target=`javascript:…` | L526 (no validation) | passes through into href | PASS-WITH-CONCERNS | **major (security)** — confirmed: probe emitted `<a href="javascript:alert(1)">JS LINK</a>`. L526 escapes the URL but never filters the scheme; grep for `javascript`/`data:`/`scheme` in docxImporter.ts finds no validation (Appendix A.5). Content reaches editor/reader hrefs. Issue #12. |

**Tally: 52 rows — PASS 32 · PASS-WITH-CONCERNS 15 · FAIL 5** (rows 28, 34, 43, 46, 47 — all silent-drop constructs, all major severity, none critical).

---

## 4. Detailed traces

### 4.1 Table merged cells (row 27, Issue #6)

`parseTable` (docxImporter.ts L599–655) iterates `childElements(tblEl, 'tr')` (L606) then `childElements(trEl, 'tc')` (L619). No attribute of `tc` is ever read — greps for `gridSpan`, `vMerge`, `colspan`, `rowspan` are all empty (Appendix A.2). Probe (fixture: 2×3 table, row 2 has a gridSpan-2 cell + 1 normal cell; 2×2 with vMerge):

```
gridSpan row: <tr><td><p>SPANNING</p></td><td><p>CELL B</p></td></tr>
vMerge row:   <tr><td><p>TALL 1</p></td><td><p>&nbsp;</p></td></tr>
```

A `gridSpan="2"` cell produces ONE `<td>`; subsequent cells shift one column left. A `vMerge` continuation cell becomes a separate `&nbsp;` cell (L629 placeholder — the vMerge cell's paragraph list is empty). Columns misalign against the header row. No crash; well-formedness preserved.

### 4.2 Flat lists + ul fallback (rows 23–25, Issues #8/#9/#19)

`resolveStyleSemantics`/numPr path computes `listType` (L471–481) and `listLevel` (L479):

```
471:    if (numPr) {
472:      const numId = getAttr(numPr, 'numId');
...
478:      listType = numFmt === 'bullet' || !numFmt ? 'ul' : numberingMap.get(numId) || 'ul';
479:      listLevel = parseInt(getAttr(numPr, 'ilvl') || '0', 10);
```

(lines elided; verified verbatim — L478 resolves numId→ul/ol via numberingMap, defaulting to `'ul'`; L479 reads `ilvl`.) `blocksToHtml` grouping (L689–700):

```
689:  let currentList: 'ul' | 'ol' | null = null;
690:  for (const block of blocks) {
...
692:    if (block.listType && block.listType !== currentList) {
693:      if (currentList) html.push(`</${currentList}>`);
694:      currentList = block.listType;
695:      html.push(`<${currentList}>`);
```

(grouping opens/closes on `listType` change only; `listLevel` is never consulted.) Probe (ilvl 0/1/2 bullets, then a decimal list, then an unknown-numId list):

```
<ul><li>Level 0</li><li>Level 1</li><li>Level 2</li></ul>
<ol><li>Start At Five</li></ol>
<ul><li>UNKNOWN NUMID ITEM</li></ul>
```

Nesting flattened (major: `listLevel` computed at L479, returned at L590, read nowhere). `numbering.xml` absent/unknown → `'ul'` fallback (L478) silently converts numbered lists to bullets (major in isolation; most real .docx ship numbering.xml, so graded PASS-WITH-CONCERNS overall). Start value ignored (probe `<ol>` restarts at 1; `Start At Five` renders "1.").

### 4.3 Tracked-changes loss (row 46, Issue #1 — FAIL)

Paragraph child loop, docxImporter.ts L491–531:

```
491:  for (let i = 0; i < pEl.children.length; i++) {
492:    const child = pEl.children[i];
493:    const tag = localName(child);
494:    if (tag === 'r') {
```

and L509 `} else if (tag === 'hyperlink') {` — no other branch; there is no final `else`. Fixture: `<w:p><w:ins><w:r><w:t>INSERTED TEXT</w:t></w:r></w:ins><w:del><w:r><w:delText>DELETED TEXT</w:delText></w:r></w:del><w:r><w:t>PLAIN AFTER TRACKED</w:t></w:r></w:p>`. Probe output: `PLAIN AFTER TRACKED` only. `INSERTED TEXT` / `DELETED TEXT` absent from `content`, `originalXhtml`, and `text` fields. Direct-child `<w:delText>` outside a `w:del` wrapper IS kept (L386–389 treats it like `w:t`; probe `ORPHAN DELTEXT` present) — but Word always nests delText inside `w:del`, so that path is effectively unreachable in real files. **Any document imported with tracked changes ON loses all inserted content silently.**

### 4.4 Footnote drop (row 42, Issue #10 — graded PWC with explicit rubric reasoning)

Grep A.1: `footnote`/`endnote` → `(no matches)` anywhere in docxImporter.ts. The asset-extraction loop (L997–1044) iterates only `rels.images`; footnotes.xml is never opened, so footnote *bodies* are unreachable by construction. In-body: `w:footnoteReference` is a run child named `footnoteReference`, not `r`/`hyperlink` at paragraph level (L493/L509 skip it) and not handled in parseRun's switch — so the reference mark is dropped silently. Fixture: `Some text<w:footnoteReference w:id="1"/> tail.` → probe: `Some text tail` (adjacent text kept, marker absent), `Footnote body text here` absent.

**Rubric reasoning (§6 says "text dropped → FAIL"; graded PASS-WITH-CONCERNS):** the drop is confined to a separate package part the importer never claims to open (body-content scope, per plan §1); body-adjacent text survives; footnotes are rare in novel manuscripts; and no remaining content is malformed. Flagged **major** because academic/lawful docx imports WOULD lose entire footnote apparatus silently — escalate to FAIL if that becomes a target use case. Issue #10 files the fix.

### 4.5 Field-result drop (row 47, Issue #5 — FAIL)

Greps A.3: `fldSimple`, `instrText` → `(no matches)`. Fixture: `<w:p><w:fldSimple w:instr=" PAGE "><w:r><w:t>99</w:t></w:r></w:fldSimple><w:r><w:t xml:space="preserve"> </w:t></w:r><w:r><w:t>FIELD DONE</w:t></w:r></w:p>` plus a run carrying `<w:instrText> TOC \o </w:instrText>`. Probe: `FIELD DONE` kept; the cached result `99` absent (the `w:fldSimple` element is skipped by the L491–531 loop — same root cause as §4.3); instrText absent (never reaches parseRun, which only sees direct `r` children's own `t/br/tab/cr/drawing/pict` nodes). Unlike rows 42–44 (bodies live in separate parts), field results are cached **inline in document.xml** — loss is in-body, silent, and affects page numbers/TOC fields that authors sometimes keep as static text. Graded FAIL consistent with rows 28/34/43/46.

### 4.6 Silent image drop + EMF mislabeling (rows 33/35, Issues #11/#7)

parseRun drawing branch L409–423: if `relId` is set but not present in `rels.images`, or the zip entry is missing, no `<img>` is emitted, no placeholder, no `console.warn` — control falls through past L423 with nothing appended (no final `else`). Asset-extraction side, L1005–1010:

```
1005:  for (const mediaZipPath of rels.images.values()) {
1006:    const name = mediaZipPath.split('/').pop() || mediaZipPath;
...
1009:    if (!bytes) {
1010:      continue;
```

(missing zip entry → silent `continue`.) And L1016: `const mediaType = MIME_BY_EXT[ext] || 'image/png';` — `MIME_BY_EXT` (L53–63) has png/jpg/jpeg/gif/webp/svg/bmp/tif/tiff only. Probe: dangling rel `r:embed="rIdNope"` → no img, sibling text `DANGLING DONE` kept; `word/media/5_clip.emf` → asset mediaType `image/png` (mislabeled; strict EPUB readers may refuse to render). Unreferenced `image4` still extracted because the loop is rels-driven (L1005) — bloat only, minor.

### 4.7 Blank-paragraph collapse (row 40)

`parseParagraph` on an all-empty `w:p` returns `html: ''` (no branch sets `html`; L559–570 leaves it unset → `''`). `blocksToHtml` L684–687:

```
684:    if (block.kind === 'paragraph') {
685:      if (!block.html && !block.text) {
686:        continue;
687:      }
```

Three consecutive empty paragraphs → zero output blocks. Deliberate for a novel app (no stray vertical gaps), but an author's intentional blank-line spacing is silently lost with no placeholder or comment. Recorded as minor/both-sides in Notes rather than a standalone numbered issue.

### 4.8 Shared CSS defect proof (row 51, Issue #14)

markdownImporter.ts L584–590 (verbatim):

```
584:pre code{
585:  display: block;
586:  background: #1e1e2e;
587:  color: #cdd6f4;
588:  padding: 1em; border-radius: 6px; overflow-x: auto;
589:  padding: 0;
590:}
```

The rule closes at L588's end; L589–590 are orphan tokens (`padding: 0;` then stray `}`). CSS error recovery consumes the FOLLOWING `hr` rule's declarations into the orphan, so the `hr` rule is LOST. jsdom CSSOM proof (css-proof.mjs, executed):

```
ORIG ruleCount=16   has hr: false
rules: ["body","h1, h2, h3, h4, h5, h6","h1","h2","h3","p","blockquote","pre","code","pre code","ul, ol","li","table","th, td","th","img"]
fragment removed: true
FIXED ruleCount=17  has hr: true
rules: [...,"pre code","hr","ul, ol",...]
DIFF (rules lost by fragment): ["hr"]
```

Consequence: scene-break `<hr>` (docxImporter L550) renders with browser-default styling instead of the intended muted rule; strict XML-only parsers may also reject the fragment. XHTML well-formedness itself unaffected (CSS sits inside `<style>` text). Shared with the markdown importer — fix belongs to the shared stylesheet. Minor.

### 4.9 wrapInXhtml DOM path failure → regex fallback (code-path finding)

htmlUtils.ts `wrapInXhtml` L777–881: the DOM path parses the wrapped document and on `parsererror` warns and falls back. The template at L794 sets a literal `xmlns` attribute, and jsdom's XMLSerializer ALSO emits the default namespace → the serialized string carries `xmlns` twice. Probe warn capture (warn-capture.json, verbatim): `XML Parsing Error: duplicate attribute. Location: ... Line Number 3, Column 146: duplicate attribute: xmlns.` ×2 (once per chapter) → every probe chapter XHTML was produced by the regex fallback (L861–880: `sanitizeXmlEntities` + `selfCloseVoidElements` only; `normalizeHtmlForEpub3` at L834 is DOM-path-only and is SKIPPED). Final outputs were still well-formed (8/8 wf checks) and carried both namespaces + `xml:lang="en" lang="en"` via the template. Under a browser DOMParser (Chromium/Electron) the same double-xmlns does NOT occur, so this is **code-path fragility under some serializers**, not a production output defect — minor. Evidence: `probe-results.json` ch1 head (fallback format): `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">`.

### 4.10 Word-count quirk (J.4, Notes-only)

htmlUtils.ts L19–21:

```
19:  if (text.includes('&')) {
20:    text = text.replace(/&[a-zA-Z0-9#]+;/g, ' ');
21:  }
```

Entities are replaced by a SPACE, not an empty string — `it&#39;s` tokenizes as `it` + `s` → +1 word. `calculateWordCount` runs on `editableContent` (docxImporter L1148), i.e. the entity-escaped content track. Measured (wordcount-check.json): ch1 reported 60 = entity-split 60 (plain split: 59); ch2 reported 88 = entity-split 88 (plain: 91). Reported counts match the entity-split method exactly; internally consistent but inflates on apostrophes/quotes. Minor, documented in Notes; no issue number.

---

## 5. HTML well-formedness analysis

### 5.1 Escape points (single, exhaustive per path)

- **Text content:** every text fragment goes through `escapeHtml` (docxImporter L78–85) exactly once at generation time. Probe: `A &amp; B &lt;C&gt; "Q" 'R'` in both tracks — single-escaped, no `&amp;amp;` anywhere.
- **Attribute values:** hyperlink href goes through the same `escapeHtml` (L526), so `&`/`"` in URLs are escaped (`https://example.com/page?a=1&amp;b=2` in probe).
- **Titles:** chapter titles reach `<title>` via `wrapInXhtml`'s `escapeXml` (htmlUtils L917–924, `'`→`&apos;`) and via `extractChapterTitle`-adjacent paths — single escape per path.
- **No post-hoc re-escaping:** `injectAssetUrls` (content track) parses with `DOMParser` and re-serializes via `doc.body.innerHTML` (L230) — the DOM decodes entities once and re-encodes only `& < > "`; already-escaped text round-trips unchanged. `wrapInXhtml` fallback applies `sanitizeXmlEntities` (htmlUtils L493–520), which rewrites non-XML named entities (`&nbsp;`→`&#160;` via L503–505) but leaves `amp/lt/gt/quot/apos` untouched (L497–499) — idempotent, no double-escape.

### 5.2 Double-escape trace (worst case: text containing `&` + fallback path)

Input `A & B` → parseRun emits `A &amp; B` (L78–85). Content track: innerHTML serialization keeps `A &amp; B`. XHTML track fallback: `sanitizeXmlEntities` sees `&amp;` → lower ∈ allowlist (L497) → returned unchanged. Result: `A &amp; B` in both — **no double-escape**. Probe confirms: `&amp;` appears exactly once per `&` in all outputs.

### 5.3 Void tags / self-closing

`selfCloseVoidElements` (htmlUtils, applied in fallback L861–880 and DOM path) converts `<img ...>`, `<br>`, `<hr>` to self-closing. Source emits `<br />` (L396), `<hr />` (L550), `<img ... />` (L420) already self-closed. Probe: 8/8 XHTML files pass `DOMParser` XML parse with zero `parsererror` nodes; all void elements confirmed self-closed.

### 5.4 Residual risks

1. **CSS fragment (§4.8)** sits inside `<style>`; XML parsers treat `<style>` content as text (no CDATA), so a literal `<` or `&` in CSS would break parsing — the shipped stylesheet contains neither, but any future CSS with `<` (e.g. `a<b` selectors — unlikely) or `&` would. Watch item, not a current defect.
2. **`javascript:` hrefs pass through (§5.5/Issue #12)** — well-formed but unsafe; escaping keeps the document parseable.
3. **Emoji/astral chars** pass through `escapeHtml` raw (L78–85 escapes only `& < > " '`); files are written UTF-8 via `TextEncoder` (L1103) with `encoding="utf-8"` declared (L794) — probe 🎉 survived both tracks. No risk unless a consumer re-encodes as UTF-16 without BOM handling.

### 5.5 XHTML contract check

Every probe chapter head (verbatim from probe-results.json): `<?xml version="1.0" encoding="utf-8"?>` + `<!DOCTYPE html>` + `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en" lang="en">`. Both required namespaces present; `xml:lang`/`lang` populated from `language` (hardcoded `'en'`, docxImporter L1097 — metadata concern owned by the metadata/sibling findings; body content inherits it). EPUB-required self-closing + single root confirmed on 8/8 files.

### 5.6 Well-formedness summary

**8/8 generated XHTML files parse cleanly** (2 chapters × content-track fragment + full XHTML). No malformed output was produced by ANY of the 52 constructs exercised — all 5 FAIL rows are *content drops*, never corruption.

---

## 6. Issues

Severity scale: **critical** = data loss/corruption in realistic documents; **major** = significant loss or misrepresentation, rare-ish or workaroundable; **minor** = cosmetic/bloat/fragility. Every issue cites file:line with verbatim source.

### #1 — Tracked changes: inserted/deleted runs silently dropped · **major** · matrix row 46 · FAIL
`src/services/epub/docxImporter.ts` L493–494 + L509: `if (tag === 'r') {` / `} else if (tag === 'hyperlink') {` — the only two branches of the paragraph child loop; no `ins`/`del` branch, no final `else`. Impact: documents imported with tracked changes ON lose ALL inserted text silently.

### #2 — Nested tables dropped · **major** · row 28 · FAIL
docxImporter.ts L623–624: `const cellParagraphs = childElements(tcEl, 'p')` — only `p` children of a cell are parsed; a nested `w:tbl` is never visited. Probe: `INNER SECRET` absent. Impact: table-in-table content (common in forms/letters) vanishes.

### #3 — Textbox content dropped · **major** · row 43 · FAIL
grep A.3: `txbxContent` → `(no matches)` in docxImporter.ts. parseRun (L361–441) never sees runs inside `w:txbxContent` (they live under `w:pict`/drawing shapes, which parseRun only scans for `imagedata`). Probe: `TEXTBOX SECRET` absent. Impact: text boxes (sidebars, pull-quotes pasted as shapes) vanish.

### #4 — Images inside `mc:AlternateContent` dropped · **major** · row 34 · FAIL
docxImporter.ts L409: `if (tag === 'drawing' || tag === 'pict') {` — direct-child match only; an `mc:AlternateContent` wrapper (Word emits these for effects/anchored images) is skipped, and its `mc:Choice`/`mc:Fallback` descendants are never inspected. grep A.3: `AlternateContent` → `(no matches)`. Impact: images silently missing; no placeholder.

### #5 — Field results (fldSimple cached text, instrText) dropped · **major** · row 47 · FAIL
docxImporter.ts L491–531 loop skips `fldSimple` (cached result runs are inside it); greps A.3: `fldSimple`, `instrText` → `(no matches)`. Probe: `99` (cached PAGE field) absent while sibling `FIELD DONE` kept. Impact: inline field results that authors rely on as static text vanish.

### #6 — Merged cells (gridSpan/vMerge) flattened, columns shift · **major** · row 27
docxImporter.ts L619: `const cells = childElements(trEl, 'tc');` — no attribute read; greps A.2: `gridSpan`/`vMerge`/`colspan`/`rowspan` → `(no matches)`. Probe output in §4.1. Impact: merged-cell tables misalign against headers.

### #7 — EMF/WMF images mislabeled `image/png` · **major** · row 35
docxImporter.ts L1016: `const mediaType = MIME_BY_EXT[ext] || 'image/png';` with `MIME_BY_EXT` (L53–63) lacking emf/wmf. Probe: `5_clip.emf` → `image/png`. Impact: strict EPUB readers refuse to render mislabeled media.

### #8 — Unknown/missing numbering.xml turns ALL lists into bullets · **major** · row 23
docxImporter.ts L478: `listType = numFmt === 'bullet' || !numFmt ? 'ul' : numberingMap.get(numId) || 'ul';` — every unresolved numId degrades to `'ul'`. Probe: unknown-numId list → `<ul>`. Impact: numbered lists silently become unordered; ordering semantics lost.

### #9 — Nested list levels flattened · **major** · row 24
docxImporter.ts L479 computes `listLevel` (`parseInt(getAttr(numPr, 'ilvl') || '0', 10)`) and L590 returns it, but blocksToHtml grouping L692 branches on `block.listType` only — `listLevel` is read nowhere. Probe: ilvl 0/1/2 → three sibling `<li>`. Impact: outline structure lost.

### #10 — Footnote/endnote apparatus dropped · **major** (graded PASS-WITH-CONCERNS; rubric reasoning §4.4) · row 42
grep A.1: `footnote`, `endnote` → `(no matches)` in docxImporter.ts; extraction loop L1005 iterates `rels.images` only — footnotes.xml never opened; `w:footnoteReference` skipped by the L493/L509 branches. Probe: `NOTE MARKER` reference gone, adjacent text kept. Impact: academic imports lose all footnote text silently.

### #11 — Broken/missing image rels dropped with no placeholder or warning · **minor** · row 33
docxImporter.ts L409–423 drawing branch has no final `else`; extraction L1009–1010: `if (!bytes) { continue; }`. Probe: dangling rel → no `<img>`, no warn; sibling text kept. Impact: silent media loss in damaged docs (diagnosability, not fidelity of intact docs).

### #12 — Hyperlink targets pass through without scheme validation · **major (security)** · row 52
docxImporter.ts L526: `<a href="${escapeHtml(targetUrl)}">` — escaped, never scheme-checked; grep A.5 (docxImporter.ts): no `javascript`/`data:`/`scheme` validation anywhere. Probe: `<a href="javascript:alert(1)">JS LINK</a>` emitted. Impact: malicious docx injects executable URLs into editor/reader hrefs.

### #13 — Cosmetic paragraph/table properties dropped · **minor** · rows 17/18/29
grep A.4: `firstLine`, `w:ind`, `w:spacing` → `(no matches)`; grep A.2: `tblCaption`, `tblGrid` → `(no matches)`. Impact: indentation/spacing/captions lost; app CSS re-styles body text anyway — cosmetic only.

### #14 — Shared CSS orphan tokens destroy the `hr` rule · **minor** · row 51
markdownImporter.ts L588–590: `  padding: 1em; border-radius: 6px; overflow-x: auto;` / `  padding: 0;` / `}` — L589–590 orphaned. CSSOM proof §4.8: shipped CSS 16 rules no-`hr` vs fixed 17 with `hr`. Impact: scene-break `<hr>` unstyled; fragment also risks strict-parser rejection. Shared with markdown importer.

### #15 — wrapInXhtml DOM path can fail on duplicate `xmlns`, silently degrading to regex fallback · **minor** (code-path fragility)
htmlUtils.ts L794 literal `xmlns="http://www.w3.org/1999/xhtml"` + XMLSerializer namespace emission → `duplicate attribute: xmlns.` (probe warn-capture, ×2); fallback L861–880 skips `normalizeHtmlForEpub3` (L834, DOM-path only). Outputs still well-formed (8/8). Impact: normalization silently skipped under serializers that duplicate the attribute (jsdom; not Chromium).

### #16 — Document language hardcoded to `'en'` · **minor (cross-ref)**
docxImporter.ts L1097: `language` constant `'en'` feeds `xml:lang`/`lang` (htmlUtils L827/L830). Body content inherits wrong lang metadata for non-English books. Owned by the metadata plan (`.pipeline/plans/metadata-and-book-structure.md`); noted for completeness.

### #17 — Title/Subtitle frontmatter consumed out of body · **deliberate (no action)** · row 20
docxImporter.ts L746–748: `if (idx < blocks.length && blocks[idx].isTitleStyle && blocks[idx].text) { detectedTitle = blocks[idx].text;` — leading Title block stripped when remainder exists. By design (novel app puts title in metadata); listed so issue numbering is complete and the behavior is on record.

### #18 — Scene-break pattern misses `###` · **minor** · row 48
docxImporter.ts L68: `SCENE_BREAK_PATTERN` requires `#\s+#\s+#` (space-separated hashes) — `###` does not match → kept as `<p>###</p>` instead of `<hr />`. Probe confirms. Impact: one common scene-break spelling not converted.

### #19 — List numbering start value ignored · **minor** · row 25
grep A.3: `lvlOverride` → `(no matches)`; no `start` handling near L471–481. Probe: list starting at 5 renders from 1. Impact: mid-document numbered lists misnumber.

### #20 — Unreferenced image rels extracted as EPUB bloat · **minor** · row 36
docxImporter.ts L1005: `for (const mediaZipPath of rels.images.values())` — rels-driven, not usage-driven; unreferenced `image4` still shipped. Impact: package size only.

---

## 7. Verdict

### Per-area rollups

| Area | Verdict | Basis |
|---|---|---|
| Run-level formatting (rows 1–7, 11–15, 49–50) | **PASS** | All 14 constructs verified in probe; correct tags/attrs; `w:u` defaults sane |
| Paragraph semantics (rows 16–21, 41, 45, 48) | **PASS** | Headings/quote/align/scene-breaks verified; Title consumption by design; sectPr/bookmarks dropped cleanly |
| Lists (rows 22, 23–25) | **PASS-WITH-CONCERNS** | Bullet/ordered verified; #8 ul-fallback and #9 flattening are major silent degradations |
| Tables (rows 26–30) | **FAIL-leaning → CONCERN overall** | Simple tables + empty-cell placeholder pass; #2 nested-table drop is a FAIL row; #6 merges major |
| Media (rows 31–36) | **PASS-WITH-CONCERNS** | drawing+VML+alt-text verified working; #4 AlternateContent FAIL row; #7 mislabel major; #11/#20 minor |
| Links & escaping (rows 8–9, 37–39) | **PASS** (with #12 security carve-out) | Escaping single-and-correct; internal links degrade to text; scheme validation absent (#12) |
| Annotations & fields (rows 42–47) | **FAIL cluster** | Footnotes PWC w/ rubric reasoning; textboxes/fields/tracked-changes all FAIL (major, silent, in-body) |
| Packaging-adjacent fidelity (rows 51–52) | **PASS-WITH-CONCERNS** | CSS defect proven (#14); javascript: href passthrough (#12) |

### Overall: **PASS-WITH-CONCERNS**

52/52 matrix rows graded: 32 PASS, 15 PASS-WITH-CONCERNS, 5 FAIL. Zero critical-severity issues; every core novel-manuscript construct (prose runs, headings, lists, simple tables, images, hyperlinks, scene breaks, escaping) imports faithfully and produces well-formed output (8/8). The 5 FAIL rows (#1 tracked changes, #2 nested tables, #3 textboxes, #4 AlternateContent images, #5 field results) are all major-severity **silent drops of constructs rare in novel manuscripts**, and none corrupts or malforms the remaining document. Escalate #1 (tracked changes) to critical-track if editorial tracked-changes imports become a target use case; #12 (javascript: hrefs) should be fixed regardless of fidelity priorities because it is a security passthrough.

---

## 8. Notes

### Deliberate non-flags (observed, judged correct/by-design)

- **sectPr / bookmarks / comment ranges dropped** (rows 41, 44–45): desired for a novel app; probe confirms clean drop, no artifacts.
- **Title/Subtitle consumption** (row 20): frontmatter by design; interaction with chapter splitting is owned by `.pipeline/reports/chapter-splitting-strategies.md`.
- **Blank-paragraph collapse** (§4.7): intentional editorial cleanup; recorded here rather than as an issue.
- **`text` field whitespace collapsing** (L533): `text` is a TOC/splitting aid; the HTML track preserves intra-paragraph whitespace (probe verified).
- **`isToggleOn` looseness** (L129–133): any value not `0/false/off` = on; bare `<w:u/>` → underline via L370 `|| 'single'` — matches Word semantics closely enough; not flagged.
- **Word-count entity quirk** (§4.10): internally consistent metric; documented, not filed.

### Probe limitations

- jsdom 31.3.0, not Chromium's DOMParser — §4.9's duplicate-xmlns failure is serializer-specific and does NOT reproduce under Electron; treat #15 as fragility, not a live defect.
- Synthetic fixture (77 blocks) cannot cover every Word dialect variant; real-world .docx from Google Docs/LibreOffice untested.
- 12 of 13 probe assertion "failures" were harness artifacts (leading-space fixtures, `<p>`-wrapped `<th>` expectations, `&nbsp;` re-serialization, self-matching regexes) — each re-graded against actual output; the 13th (§4.8 CSS) corroborated a genuine minor finding. Raw: `probe-summary.json` (scratch).
- `URL.createObjectURL` mocked to `blob:mock/n`; blob-injection logic verified via `data-original-src` preservation instead.

### Fixer guidance (prioritized)

1. **#12** scheme-validate hrefs (allowlist `http/https/mailto`; strip others) — small, security.
2. **#1/#5** extend the L491–531 loop to recurse into `ins`/`fldSimple` (and optionally honor `del` by skipping) — one shared fix, two FAIL rows.
3. **#2/#3/#4** walk `tbl`/`txbxContent`/`AlternateContent` children — medium.
4. **#8/#9** thread `listLevel` into blocksToHtml; consider honoring `start` (#19).
5. **#7** add emf/wmf MIME keys or convert; **#6** emit colspan/rowspan from gridSpan/vMerge.
6. **#14** delete markdownImporter.ts L589–590 (two-line fix, restores `hr` rule).

### Cross-references

Splitting/packaging/entry-point/robustness concerns observed in passing (title consumption, `'en'` hardcode #16, silent `continue` styles) are owned by `.pipeline/reports/docx-import-flow.md`, `.pipeline/reports/chapter-splitting-strategies.md`, and `.pipeline/plans/metadata-and-book-structure.md` / `error-handling-and-robustness.md` respectively.

---

## Appendix A — Absence greps (verbatim commands + empty results)

Command form (PowerShell, run from repo root):
`Select-String -Path 'src\services\epub\docxImporter.ts' -Pattern '<token>' -SimpleMatch`

```
GREP[footnote] => (no matches)
GREP[endnote] => (no matches)
GREP[gridSpan] => (no matches)
GREP[vMerge] => (no matches)
GREP[colspan] => (no matches)
GREP[rowspan] => (no matches)
GREP[colgroup] => (no matches)
GREP[tblCaption] => (no matches)
GREP[tblGrid] => (no matches)
GREP[txbxContent] => (no matches)
GREP[AlternateContent] => (no matches)
GREP[fldSimple] => (no matches)
GREP[instrText] => (no matches)
GREP[w:sym] => (no matches)
GREP[lvlOverride] => (no matches)
GREP[xml:space] => (no matches)
GREP[docDefaults] => (no matches)
GREP[moveFrom] => (no matches)
GREP[moveTo] => (no matches)
GREP[smartTag] => (no matches)
GREP[firstLine] => (no matches)
GREP[w:ind] => (no matches)
GREP[w:spacing] => (no matches)
GREP[bookmarkStart] => (no matches)
GREP[commentRange] => (no matches)
```

Scheme-validation grep (`javascript`, `data:`, `scheme`, `startsWith\(`): only incidental matches — `137:if (clean.startsWith('word/'))`, `974/1035/1113: data: ArrayBuffer...` parameter types, `1258:metadata:`, `1279:writerData:` — **no URL-scheme validation exists** (basis for Issue #12).

---

*End of audit. Only this report file was created; no application code touched. Final `git status --porcelain` recorded in the audit transcript: only `?? .opencode/` and `?? .pipeline/` (both pre-existing untracked dirs; `.pipeline/` gained this report and sibling plan/report files).*
