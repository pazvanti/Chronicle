# AUDIT PLAN — `chapter-splitting-strategies`: Automatic chapter-splitting logic (strategies A–D)

> **TYPE: AUDIT / VERIFICATION PLAN — NO CODE CHANGES.**
> The implementer (`plan-implementer`) must NOT edit, create, or delete any application
> source file (`src/**`, `src-tauri/**`, `package.json`, lockfiles, configs), must NOT
> touch `.pipeline/findings.json`, `.pipeline/plans/**` (including `docx-import-flow.md`
> and this file), or any other finding's report. The ONLY writable locations are:
> 1. The audit report: `C:\Projects\Chronicle\.pipeline\reports\chapter-splitting-strategies.md`
>    (create the `reports` directory if missing — it does not exist as of planning time).
> 2. The scratch dir: `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\` (throwaway
>    tooling for the optional dynamic checks only; a planner probe script
>    `probe-l851.mjs` already lives there and may be reused or ignored).
> If any step seems to require a source edit, STOP and record it as a finding instead.

Baseline repo state (verified by planner on 2026-12-15): commit `fd1de43` ("DocX Import"),
tree clean except untracked `.opencode/` and `.pipeline/`. Node v22.23.3, Windows.
The sole file under audit is `src/services/epub/docxImporter.ts` (1290 lines, verified).
All line numbers below were verified against that commit; the implementer must re-verify
each cited range before quoting it (any line drift = note it in the report).

---

## 1. Objective

Verify the core requirement of the DOCX import feature: **"The application should import
DOCX files and automatically parse and split them into chapters."** Concretely, audit
`splitDocxBlocksIntoChapters` (`docxImporter.ts` L733–967) and everything feeding it:

- `CHAPTER_HEADING_PATTERN` (L65–66) and `SCENE_BREAK_PATTERN` (L68);
- style → semantics resolution: `parseStylesMap` (L194–227), `resolveStyleSemantics`
  (L229–273);
- `ParsedBlock` flag production: `parseParagraph` (L446–594), `parseRun` page-break
  handling (L390–397), text normalization (L533);
- the four split strategies: A = Word heading styles (L835–868), B = heuristic headings
  (L870–918), C = page-break groups (L920–953), D = single-chapter fallback (L955–967);
- downstream chapter mapping in `parseDocxToBook` (splitter call L1081–1084; per-chapter
  `chapter-N` / `Text/chapterN.xhtml` / TOC level-1 mapping L1140–1179).

Deliverable: a verdict report at `.pipeline/reports/chapter-splitting-strategies.md`
(structure in §6) with PASS / PASS-WITH-CONCERNS / FAIL per strategy A–D.

### Out of scope
- EPUB export internals, CSS, asset handling, Tauri shell, UI wiring (other findings own
  those; see `.pipeline/findings.json`). Only touch them if a splitting verdict is
  unknowable without a 5-line peek (then cite, don't audit).
- `.pipeline/plans/docx-import-flow.md` and any other plan/report: read-only at most.

---

## 2. Step 0 — Baseline capture (do first)

1. `git -C C:\Projects\Chronicle rev-parse HEAD` → record; expect `fd1de43…`. If different,
   re-verify every cited line range in this plan before use.
2. `git -C C:\Projects\Chronicle status --porcelain` → record. Expect only `?? .opencode/`
   and `?? .pipeline/`. Any modified `src/**` file = stop, record blocker in report.
3. `node --version` → record (expect v22.x).
4. Confirm file length: `(Get-Content src\services\epub\docxImporter.ts).Count` → 1290.

---

## 3. Step 1 — Static trace: patterns, styles, block flags

### 3.1 The two patterns (read L65–68 verbatim)

- `CHAPTER_HEADING_PATTERN` (L65–66), case-insensitive, fully anchored `^…$`:
  - Branch 1: `(chapter|chapitre|capítulo|capitulo|capitolul|kapitel|part|book|act|section)`
    + `\s+` + (`\d+` | `[ivxlcdm]+` | English words `one`…`twenty`) + optional
    `(?:[\s:.\-–—].*)?` — note the separator class is space, colon, period, hyphen,
    en-dash, em-dash. **Comma, `!`, `?` are NOT separators** → `Chapter 1, Reprise`,
    `Chapter 1!`, `Chapter 1?` do NOT match.
  - Branch 2 (bare keywords, no number allowed): `prologue`, `epilogue`, `introduction`,
    `preface`, `foreword`, `afterword`, `acknowledg(e)ments`, `dedication`,
    `appendix(\s+[a-z0-9]+)?` — anchored, so trailing text breaks the match
    (`The Prologue`, `Introduction to Rome`, `Dedication to Mom`,
    `Acknowledgments and Thanks`, `Appendix: The Tables` do NOT match).
  - Number words are **English-only**; `Kapitel Ein`, `Chapitre un` do NOT match,
    while `Kapitel 1`, `Kapitel II`, `Chapitre 2` DO (digit/roman branches are
    language-neutral). `[ivxlcdm]+` has no validity check → `Chapter MID`,
    `Chapter CIVIL`, `Chapter LXXIX` all match (over-match).
- `SCENE_BREAK_PATTERN` (L68): `***`+, `* * *`, `---`+, `___`+, `~~~`+, `# # #`,
  `• • •`. Not matched: `⁂`, `✦ ✦ ✦`, `— — —`, `**` (two), `* *` (two).

**IMPORTANT — text normalization interacts with the patterns:** `parseParagraph`
normalizes `text` via `plainText.replace(/\s+/g, ' ').trim()` (L533) before any pattern
test. JS `\s` includes NBSP (U+00A0), so `Chapter\u00A01` and ` Kapitel 1 ` are
normalized before matching (they match; a raw pre-normalization probe would mislead).
The implementer's probe harness MUST normalize the same way when testing pattern rows.

### 3.2 Regex probe table (regenerate, then compare)

Run a Node probe (see §5 layer-1 harness; pure regex, no DOM) over the sample list
below and record ACTUAL results in the report appendix. Expected values per static
reading (planner verified most rows on 2026-12-15; recompute all — do not copy these
as "actual"):

| Input | Expected match | Note |
|---|---|---|
| `Chapter 1`, `Chapter 12`, `Chapter 100` | yes | digit branch |
| `CHAPTER ONE`, `chapter twenty-one` | yes | words; case-insensitive; hyphen via separator |
| `Chapter II`, `Chapter XII`, `Chapter LXXIX` | yes | roman branch |
| `Chapter MID`, `Chapter CIVIL` | yes | **over-match** (invalid romans) |
| `Chapter 1: The Return`, `Chapter 1 - Homecoming`, `Chapter 1. Arrival`, `Chapter 1 The Beginning` | yes | separator class |
| `Chapter 1, Reprise`, `Chapter 1!`, `Chapter 1?` | **no** | comma/!/ ? not separators |
| `Chapter Thirty`, `Chapterhouse`, `The Chapter 1`, `Chaptering` | no | |
| `Prologue`, `prologue`, `Epilogue`, `Introduction`, `Preface`, `Foreword`, `Afterword`, `Acknowledgments`, `Acknowledgements`, `Dedication`, `Appendix`, `Appendix A`, `Appendix A1` | yes | bare keywords / appendix letter |
| `The Prologue`, `Introduction to Rome`, `Dedication to Mom`, `Acknowledgments and Thanks`, `Appendix: The Tables` | **no** | anchored, no tail allowance |
| `Part 3`, `Part III`, `Part One`, `Book Two`, `Act V`, `Section 1.1`, `Section 2` | yes | part/book/act/section keywords |
| `Kapitel 1`, `Kapitel II`, `Chapitre 2`, `Capítulo 3`, `Capitolul 4` | yes | digit/roman branches |
| `Kapitel Ein`, `Kapitel Eins`, `Chapitre un`, `Capitulo tres` | **no** | number words English-only |
| `Chapter` (bare) | no | number required in branch 1 |
| >90-char heading line | (pattern yes, but `isLikelyStandaloneHeading` L712 rejects >90 chars) | two-gate interaction |

Scene-break rows: `***`, `* * *`, `---`, `___`, `~~~`, `# # #`, `• • •` → yes;
`⁂`, `✦ ✦ ✦`, `— — —`, `**`, `* *`, `## ##` → no.
### 3.3 Style → semantics resolution (L194–273)

Trace and confirm in the report:

1. `parseStylesMap` (L194–227): builds `styleId → {styleId, type, name, basedOn, outlineLvl}`
   from `word/styles.xml`; missing/malformed styles.xml → empty map (swallowed, L222–224).
2. `resolveStyleSemantics` (L229–273) walks the `basedOn` chain with a cycle guard
   (`visited`, L235/L242):
   - title: name or id equals `title` (L248–249); subtitle likewise (L250–251);
     quote: name/id contains `quote` or name is `block text` (L252–253).
   - heading level: style `outlineLvl` 0–5 → level = lvl+1 (L257–258), else name regex
     `^(?:heading|titre|titlu|überschrift|uberschrift|kapitel|encabezado|cabeçalho)\s*([1-6])$`
     (L261) or id regex `^(?:heading|titre|titlu|h)\s*([1-6])$` (L262). First level found
     in the chain wins (L256 guard).
   - So: `Heading 2` → level 2; German `Überschrift 1` (name) → 1; style id `h3` → 3;
     `header 1`, `Heading 7`, `Heading 0` → no level. Verify each row with a probe
     (regexes are at L261–262 — **extract them from the file, do not retype**; see §3.5).

### 3.4 `ParsedBlock` flag production (L35–51 shape; L446–594 production)

Record a flag-production table in the report; key rows:

| Flag | Where set | Semantics |
|---|---|---|
| `kind: 'pageBreak'` | L536–538 | paragraph with NO text/html but a page break (pPr `pageBreakBefore` L466, or run `w:br type="page"` L390–393) |
| `headingLevel` | L459–462 | direct pPr `outlineLvl` 0–5 → +1 **overrides** style semantics; else style-resolved level |
| heading html | L561–562 | `<hN[ style="text-align: …;">…</hN>` (align style only for center/right/both, L554–557) |
| scene-break paragraph | L541–552 | text matches `SCENE_BREAK_PATTERN` OR empty paragraph with bottom border (L467–468) → `kind:'paragraph'`, `html:'<hr />'`, text kept |
| `isCentered` | L464–465 | `jc=center` |
| `startsWithPageBreak` | L466, L496–497 | pPr flag, or run page-break with no prior text in paragraph |
| `endsWithPageBreak` | L498–500 | run page-break after prior text |
| `isBoldOnly` | L583 | `sawTextRun && allRunsBold` (L488–489, L502–506) |
| `isAllCaps` | L572–575 | non-empty, has `[A-Z]`, equals its uppercase |
| `text` normalization | L533 | whitespace-collapsed + trimmed (incl. NBSP→space) |

Also confirm `isLikelyStandaloneHeading` (L709–728) gating order:
paragraph-only (L710) → non-empty ≤90 chars (L712) → not scene break (L713) →
**`CHAPTER_HEADING_PATTERN` match ⇒ true unconditionally** (L715 — no break/bold/center
requirement for regex-matching text) → else `precededByBreak` + no trailing `.` `,` `;`
+ (`isBoldOnly` ∨ `isCentered` ∨ `isAllCaps`) (L717–725).

### 3.5 Transcription-hazard warning (planner nearly mis-audited this)

The heading-promotion regex at L850–853 is built from a template literal:
`` new RegExp(`^<h${splitHeadingLevel}(\\b[^>]*)>([\\s\\S]*)</h${splitHeadingLevel}>$`) ``.
The source file contains **double** backslashes (`\\b`, `[\\s\\S]`), so the built regex is
the correct `^<h2(\b[^>]*)>([\s\S]*)</h2>$`. The planner's first dynamic probe
re-typed the literal with single backslashes and produced a phantom "promotion bug"
(`[sS]*`, all matches false). **Rule for the implementer: any probe must EXTRACT regex
literals or whole functions from the source file at runtime** (e.g. read the file, regex
out the template literal, `eval` it — see `probe-l851.mjs` already in the scratch dir,
which proved promotion works: `<h2>Chapter Two</h2>` and
`<h2 style="text-align: center;">Chapter Two</h2>` both promote to `<h1…>` correctly).
Do NOT report an L850–853 bug without reproducing it via file-extracted source.

---

## 4. Step 2 — Static trace: `splitDocxBlocksIntoChapters` (L733–967)

Reproduce this pseudocode in the report, annotating each line with the cited range and
your verification result (confirmed / drifted):

```
fn splitDocxBlocksIntoChapters(blocks, fallbackTitle):
  # -- Frontmatter stripping (L741–775) --
  skip leading empty blocks (no text && no html)                    # L743–745
  IF first content block .isTitleStyle && .text:                    # L746
      detectedTitle = text; idx++                                   # L747–748
      loop: skip empties; stop-consuming on pageBreak block (consumed) # L755–757
            consume isSubtitleStyle (L759–761); consume /^by\s+(.{2,60})$/i → detectedAuthor # L763–767
            else break                                              # L769
      GUARD: strip ONLY IF remaining slice has any text/html block  # L771–774
      (title-only doc ⇒ frontmatter NOT stripped, detectedTitle still set)
  workingBlocks = blocks[startIndex:]                               # L777

  # -- Strategy selection (L779–823) --
  headingCounts over blocks WITH headingLevel && text               # L780–785
  IF any headings:                                                  # L790
    topLevel = lowest level present                                 # L791 (H2-only doc ⇒ split on H2)
    SPECIAL CASE (L794–819): topLevel==1 && exactly 1 H1 && ≥2 H2
        && !detectedTitle && no content before first H1 (L802,L808)
        && ≤1 prose block between H1 and first H2 (L804–806,L808):
            detectedTitle = H1 text                                 # L809
            optional /^by …/ author line after H1                   # L811–814
            drop everything before first H2; splitHeadingLevel = 2  # L815–816
    ELSE splitHeadingLevel = topLevel                               # L817–822
  ELSE splitHeadingLevel = undefined                                # → strategies B/C/D

  pushSection(title, blocks): html = blocksToHtml(blocks)           # L828–833
      (blocksToHtml L678–707: skips html-less blocks, groups list runs into ul/ol,
       joins with \n; empty html + falsy title ⇒ section DROPPED L830)

  # -- Strategy A: Word heading styles (L835–868) --
  IF splitHeadingLevel defined:
    for block: skip kind==='pageBreak' (L841)
      IF headingLevel===splitHeadingLevel && text:                  # L842
        flush previous group UNLESS it was empty-and-untitled       # L843–848
        (pre-heading content ⇒ title 'Introduction' if first section # L845,
         else `Chapter ${sections.length+1}` — note: unreachable branch,
         since a flush only happens with a prior currentTitle OR content)
        currentTitle = block.text                                   # L849
        promoted = block.html.replace(^<hN(…)>…</hN>$ → <h1$1>$2</h1>) # L850–853 ✔ regex correct (§3.5)
        new group starts with {...block, headingLevel:1, html:promoted} # L854
      ELSE append to current group                                  # L856
    final flush: untitled leading group ⇒ bookTitle (L862) — ASYMMETRIC vs L845 'Introduction'
    return                                                          # L867 (B/C/D never run)

  # -- Strategy B: heuristic headings (L870–918) --
  index pass: prevEndedWithBreak starts true (L872); pageBreak block
      sets it true and is skipped (L875–878); precededByBreak =
      prevEndedWithBreak || block.startsWithPageBreak (L879);
      isLikelyStandaloneHeading ⇒ record index (L880–881);
      prevEndedWithBreak = block.endsWithPageBreak for text/html blocks # L883–885
  IF ≥1 index: second pass builds sections; boundary block REPLACED by
      {...b, headingLevel:1, html:`<h1>${escapeHtml(b.text)}</h1>`}  # L904
      ⇒ ORIGINAL FORMATTING (bold/center/alignment/heading attrs) LOST;
      escapeHtml = local L78–85 (& < > " ')
    same flush guards (L897, L910); return                          # L917

  # -- Strategy C: page-break groups (L920–953) --
  group blocks; new group on kind==='pageBreak' (L923–928), startsWithPageBreak
      (L929–931), endsWithPageBreak (L933–935) — each only if current group non-empty
  IF >1 non-empty groups:                                           # L938–939
    per group: title = `Chapter ${idx+1}` (L942) UNLESS first text block
      ≤80 chars && (!endsWith('.') || CHAPTER_HEADING_PATTERN match) # L943–949
      ⇒ then title = that text — BUT the block STAYS in the group html
      (L932 pushed it; pushSection renders whole group) ⇒ TITLE DUPLICATED
      in body + metadata (audit candidate; confirm against wrapInXhtml,
      htmlUtils.ts L777+, which places chapterTitle in document metadata)
    return                                                          # L952

  # -- Strategy D: fallback (L955–967) --
  drop pageBreak blocks (L956); IF any text/html ⇒ one section titled bookTitle
  ELSE placeholder section: `<h1>${escapeHtml(bookTitle)}</h1><p>Begin writing here...</p>`
      (deterministic; hardcoded English; L960–963)
  return                                                            # L966
```

Also record: `splitHeadingLevel` = **lowest** heading level present (L788/L791), so an
H2+H3 document splits on H2 and H3 stays inline; a heading with empty `text` never counts
toward `headingCounts` (L782) nor triggers a split (L842 requires `block.text`).
---

## 5. Step 3 — Scenario traces S1–S12

For each scenario: build the input (ParsedBlock arrays for the layer-1 harness, or a
hand-traced walk-through if the harness was skipped), run/predict, and record ACTUAL
output vs EXPECTED below in the report. "Exp." = expected per static trace; any mismatch
is a finding (severity per §6). All scenarios call `splitDocxBlocksIntoChapters(blocks,
'My Book')` unless noted. Block-shorthand: `P(text, flags…)` = paragraph block,
`H(n, text)` = heading block (headingLevel n, html `<hN>text</hN>`), `PB` = pageBreak
block, `TITLE`/`SUB` = title/subtitle-styled paragraph.

- **S1 — Heading-style document (strategy A).** `[H(1,'Chapter One'), P('Body…'),
  PB, H(1,'Chapter Two'), P('Body…')]`. Exp.: 2 chapters, titles `Chapter One`/`Chapter Two`,
  each body starts with promoted `<h1>` (L850–854), PB dropped (L841). Also run the
  H2-only variant `[H(2,'A'), P, H(2,'B'), P]`: splits on H2 (lowest level, L791) —
  no phantom level-1 requirement. And H3-only ⇒ splits on H3.
- **S2 — Unstyled heuristics (strategy B).** `[P('Chapter 1'), P('Text…'), PB,
  P('Prologue'), P('Text…'), P('THE NEXT DAY', isBoldOnly), P('Text…')]`. Exp.: 3 splits
  at indices 0, 2(after PB→break), 5: `Chapter 1` and `Prologue` match by regex
  (L715, unconditional); bold `THE NEXT DAY` needs precededByBreak — here previous block
  is plain text with no trailing break ⇒ `prevEndedWithBreak=false` ⇒ **NOT a split**
  (verify!); with a PB inserted before it, it splits via L717–725. Boundary headings
  become plain `<h1>` (L904): give one boundary heading `isCentered`/bold and confirm
  formatting is lost in html (expected concern, not a crash).
- **S3 — Page-break-only document (strategy C).** `[P('Chapter One'), P('Text…'), PB,
  P('Chapter Two'), P('Text…'), PB, P('Long paragraph that is definitely over eighty
  characters in total length right here yes'), P('More')]`. Exp.: 3 groups. Titles:
  group1 `Chapter One` (regex-matched, L946), group2 `Chapter Two`, group3
  `Chapter 3` (first block >80 chars ⇒ fallback numbering, L942). **Confirm title
  duplication**: group html still contains its first block (L932/L950) so `Chapter One`
  appears in both `section.title` and body html. Also: 1-group document (no PB) ⇒ C
  skipped (L939) ⇒ D.
- **S4 — Single-chapter fallback (strategy D).** `[P('Once upon a time…')]` ⇒ 1 section
  titled bookTitle (`My Book`), html = the paragraph. `[]` and `[PB, PB]` ⇒ placeholder
  `<h1>My Book</h1><p>Begin writing here...</p>` (L960–963), deterministic.
- **S5 — Frontmatter stripping.** (a) `[TITLE('My Book'), SUB('A Novel'),
  P('by Jane Doe'), PB, H(1,'Chapter 1'), P]` ⇒ detectedTitle `My Book`, detectedAuthor
  `Jane Doe`, startIndex past PB (L755–757), strategy A splits from `Chapter 1`.
  (b) Title-only doc `[TITLE('My Book')]` ⇒ guard L772 keeps block in working set ⇒
  strategy D single chapter, **but detectedTitle is still returned** (L747 precedes the
  guard) and `bookTitle` uses it (L826) — confirm chapter title = `My Book`, body =
  title text as `<p>` (title style not applied in blocksToHtml). (c) Plain unstyled
  title page (no Title style) ⇒ NOT stripped (L746 requires isTitleStyle) — expected
  concern: filename/core.xml title wins instead (parseDocxToBook L1086–1091).
- **S6 — Strategy precedence / dedupe.** Document with BOTH heading styles and literal
  `Chapter N` paragraphs: `[H(1,'Part One'), P('Chapter 1'), P, H(1,'Part Two'),
  P('Chapter 2'), P]`. Exp.: strategy A runs and RETURNS (L867) — B never executes;
  `Chapter 1` paragraphs stay inline as body text. No double-splitting. Verify.
- **S7 — Lone-H1 book-title special case (L794–819).** (a) `[H(1,'The Great Gatsby'),
  P('by F. Scott'), H(2,'Chapter 1'), P, H(2,'Chapter 2'), P]` ⇒ detectedTitle
  `The Great Gatsby`, author `F. Scott` (L811–813), split on H2, no chapter for the H1.
  (b) Same but with a prose paragraph BEFORE the H1 ⇒ special case fails (L802/L808) ⇒
  split on H1 (L818): chapter 1 titled `The Great Gatsby`. (c) 2 prose blocks between
  H1 and first H2 ⇒ also fails (L808). (d) Two H1s ⇒ special case fails (topCount≠1).
- **S8 — Multilingual.** Strategy-B inputs `Kapitel 1` (splits, digit branch),
  `Kapitel Ein` (NO split — English-only number words), `Chapitre un` (NO split),
  `Chapitre 2` (splits), `Capítulo 3` (splits). Style side: styles.xml with name
  `Überschrift 1` ⇒ heading level 1 via L261 (name regex); id `titre 2`… note L262 id
  regex has no `titre`+space alternative issue — verify `titre` id rows. Verdict
  implication: multi-language *number-word* headings silently degrade to strategy C/D.
- **S9 — False positives / negatives in B.** (a) Mid-prose standalone `Dedication` or
  `Prologue` line (no break, not bold) ⇒ **splits anyway** (L715 unconditional) — e.g.
  a chapter ending with the word on its own line; record as over-split risk. (b)
  `Chapter 1, Reprise` / `Chapter 1!` ⇒ no split (separator class); (c) `Chapter MID`
  ⇒ splits (invalid roman over-match); (d) 95-char `Chapter 1: …` ⇒ no split (L712);
  (e) bold line ending in `.` after PB ⇒ no split (L719).
- **S10 — No empty leading chapter.** (a) `[PB, PB, H(1,'Chapter 1'), P]` ⇒ first flush
  guard (L843) sees empty group + null title ⇒ no phantom `Introduction` chapter;
  expect exactly 1 chapter. (b) `[P('Preface text'), H(1,'Chapter 1'), P]` ⇒ pre-heading
  content becomes chapter titled `Introduction` (L845) — confirm even though the source
  doc had no introduction semantics (expected concern: misleading title). (c) Trailing
  content after last heading ⇒ final flush uses bookTitle only when untitled AND first
  section (L862); with a prior currentTitle it uses that title — verify the
  `Chapter ${sections.length+1}` branch at L862 is actually unreachable and say so.
- **S11 — Deterministic degenerate inputs.** `[]` ⇒ placeholder chapter (S4). All-empty
  blocks `[P(''), P('')]` (empty text AND html… note P('') has html '' via harness;
  real parser yields html '' only for pageBreak kind — use `{kind:'paragraph',text:'',html:''}`)
  ⇒ workingBlocks non-empty but no text/html anywhere ⇒ D placeholder. Frontmatter-only
  doc covered in S5b. Every run of S4/S11 must produce byte-identical output (no
  timestamps/random ids in splitter — confirm none exist).
- **S12 — Flag interactions.** (a) Direct pPr outlineLvl overriding a non-heading style
  (parseParagraph L457–462): simulate block with headingLevel from "outline" + custom
  style text ⇒ treated as heading by A. (b) `isTitleStyle` block appearing MID-document
  (after strategy selection): A ignores it (only splitHeadingLevel matters), B/C/D treat
  it as ordinary content — frontmatter scan (L743–746) only looks at the FIRST content
  block. (c) Scene-break paragraph between chapters stays inline as `<hr />` in the
  FOLLOWING group (belongs to next group's blocks) — confirm placement. (d) List items
  (`listType`) inside a chapter merge into `<ul>/<ol>` via blocksToHtml (L689–699) —
  confirm a split between two list items does not corrupt grouping.

Record for every scenario: input (verbatim), actual output JSON (or trace), expected,
verdict (match / mismatch + severity).
---

## 6. Step 4 — Optional dynamic harness (best-effort; SKIP cleanly offline)

Two tiers. Tier 1 is strongly preferred and needs no network. If a tier fails for
environmental reasons, record "SKIPPED: <reason>" in the report and fall back to the
static trace — a skipped dynamic tier is NOT a blocker and must not change verdicts
unless it was the only means to settle a specific question.

### Tier 1 — splitter-level harness (no DOM required)

`splitDocxBlocksIntoChapters` consumes plain `ParsedBlock[]` (L35–51) and touches no DOM.
Goal: execute S1–S12 against the real code.

1. Create `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\harness\`.
2. **Primary route:** bundle `src/services/epub/docxImporter.ts` with the repo's own
   rolldown (v1.2.9 at `node_modules/rolldown`, bin `./bin/cli.mjs`, format esm,
   platform node, jszip et al. bundled or externalized). Import the bundle in Node and
   call the exported `splitDocxBlocksIntoChapters`. If the bundle fails to build or
   import (transitive deps pulling browser-only globals at module top level), do not
   fight it — go to the fallback.
3. **Fallback route (deterministic):** copy verbatim into the harness: the two patterns
   (L65–68), `escapeHtml` (L78–85), `blocksToHtml` (L678–707), `isLikelyStandaloneHeading`
   (L709–728), `splitDocxBlocksIntoChapters` (L733–967), plus the `ParsedBlock`/
   `DocxChapterSection` type shapes — then **diff-check the copy against the source
   ranges** (byte-compare the extracted ranges) and state in the report that the copy
   was verified identical. This keeps the audit honest without bundling.
4. Regex probes (§3.2) and the L850–853 promotion check use **file-extracted** literals
   only (reuse `probe-l851.mjs` approach; see §3.5 warning).

### Tier 2 — full `parseDocxToBook` smoke test (optional, network-dependent)

Only if Tier 1 surfaced something needing end-to-end confirmation AND `jsdom` can be
obtained (NOT installed in repo or scratch as of planning; `npm i jsdom` requires
network — if offline, SKIP): install jsdom into the harness dir, register
`DOMParser`/`XMLSerializer` globals (docxImporter uses DOMParser at L199 etc.), synthesize
a minimal .docx with the repo's `jszip` (present in `node_modules`): zip containing
`[Content_Types].xml`, `_rels/.rels`, `word/document.xml` (required, throws otherwise —
L979–982), optional `word/styles.xml`, `word/_rels/document.xml.rels`,
`docProps/core.xml` (all optional per L984–990). Build 2–3 docx files mirroring S1/S3/S4
(Heading-styled chapters / page-break-only / empty body), run `parseDocxToBook`, and
check: chapter count, `chapter-N` ids, `Text/chapterN.xhtml` hrefs, TOC level 1
(L1140–1179), and that `wrapInXhtml` (htmlUtils.ts L777+) puts `section.title` in
metadata only — which is what makes the S3 title duplication a body-visible issue.

**Constraint:** harness writes ONLY under the scratch dir. Never `npm install` into the
repo. Never modify `package.json`/lockfiles.

---

## 7. Step 5 — Verdict rubric and report

### 7.1 Severity scale

- **CRITICAL** — data loss or fundamentally wrong split on a common, plausible document
  (e.g., chapters merged/dropped, content lost between groups).
- **MAJOR** — visibly wrong or misleading output on plausible input (duplicate titles in
  body, wrong chapter titles like spurious `Introduction`, silent strategy downgrade for
  a whole language's documents).
- **MINOR** — cosmetic/formatting loss or edge-case misbehavior (B's `<h1>` flattening
  at L904, alignment loss, over-match `Chapter MID`).
- **INFO** — observation, no user-visible impact (e.g., unreachable L862 branch,
  hardcoded English placeholder L962, `language='en'` at L1097).

### 7.2 Per-strategy verdicts (fill in from evidence)

- **Strategy A (heading styles):** PASS if S1/S6/S7/S10/S12a behave per §4–§5 and
  promotion (L850–854) verified working via file-extracted probe. Expected concerns:
  `Introduction` mislabel (S10b, MAJOR-candidate), L845 vs L862 title asymmetry (INFO).
- **Strategy B (heuristics):** expected PASS-WITH-CONCERNS. Confirm: unconditional regex
  splits (S9a, MAJOR-candidate over-split), English-only number words (S8, MAJOR for
  non-English novels — documents silently fall through to C/D), formatting flattening
  (L904, MINOR), comma/punctuation false negatives (S9b, MINOR).
- **Strategy C (page breaks):** expected PASS-WITH-CONCERNS or FAIL if S3 title
  duplication confirmed user-visible in the produced xhtml (title in metadata AND body;
  check `wrapInXhtml`). Also generic `Chapter N` renumbering (MINOR).
- **Strategy D (fallback):** expected PASS — deterministic, lossless single chapter;
  placeholder English-only (INFO).

Overall finding verdict: synthesize A–D verdicts into one line for the report header
(e.g., "Core requirement PARTIALLY MET: heading-style and page-break documents split
correctly; heuristics are English-centric with over-split risk").

### 7.3 Report file structure (`.pipeline/reports/chapter-splitting-strategies.md`)

```
# Audit Report — chapter-splitting-strategies
- Finding id, date, auditor (plan-implementer), repo commit, plan file path
## Verdict summary        (table: strategy | verdict | top severity | one-line rationale)
## Methodology            (static trace + tier1 harness + tier2 status/skip reasons)
## Scenario results       (S1–S12: input, actual, expected, match?, severity)
## Findings               (numbered; severity, line refs, repro snippet, user impact)
## Concerns & INFO notes
## Appendix A — probe outputs (pattern table ACTUAL results; promotion probe output)
## Appendix B — environment notes (node version, rolldown/jsdom availability, skips)
## Sign-off               (no source files modified — git status proof)
```

---

## 8. Success criteria (checklist — all required)

- [ ] Step 0 baseline recorded; commit matches or drift handled.
- [ ] All cited line ranges re-verified (drift noted).
- [ ] §3.2 pattern table regenerated via probe; ACTUAL vs expected recorded; NBSP
      normalization handled per §3.1.
- [ ] L850–853 promotion verified via file-extracted regex (no phantom bug, no missed
      bug) — §3.5 rule followed.
- [ ] S1–S12 each traced (static at minimum; dynamic where harness ran).
- [ ] Verdicts assigned to A, B, C, D with severities; every MAJOR+ finding has a
      minimal repro (input blocks → actual output).
- [ ] Report written to `.pipeline/reports/chapter-splitting-strategies.md` in §7.3
      structure; `reports/` dir created if needed.
- [ ] `git status --porcelain` shows NO changes under `src/**`, no changes to any other
      `.pipeline` file except the new report; proof pasted in sign-off.

## 9. Constraints (restated)

1. NO application source edits of any kind — this is an audit; fixes belong to a later
   implementation finding.
2. Writes allowed ONLY to `.pipeline/reports/chapter-splitting-strategies.md` and the
   scratch dir `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit\`.
3. Do not modify `.pipeline/findings.json`, any other plan (esp. `docx-import-flow.md`),
   or any other report.
4. No repo-level `npm install`; no lockfile/package.json changes; network use only for
   optional Tier 2 jsdom, and only into the scratch dir.
5. If blocked, write the report anyway with the blocker documented — a partial audit
   report beats no report.