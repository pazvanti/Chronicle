# Audit Report — chapter-splitting-strategies

- **Finding id:** chapter-splitting-strategies
- **Date:** 2026-12-15
- **Auditor:** plan-implementer
- **Repo commit:** fd1de4388318c9a9345fff5f7f6c447241208405
- **Plan file:** `.pipeline/plans/chapter-splitting-strategies.md`
- **File under audit:** `src/services/epub/docxImporter.ts` — splitter L733–967, helpers L65–85 / L245–262 / L534 / L678–728, metadata L1086–1098. Unmodified by this audit.
- **Overall verdict:** **Core requirement PARTIALLY MET.** Heading-style (A) and page-break (C) documents split structurally correctly, and no scenario lost content; Strategy B's heuristics are English-centric (over-split on bare keyword lines, English-only number words, boundary formatting flattened); Strategy C's title heuristic leaves the chapter title duplicated into the produced XHTML body — user-visible, which is the plan §7.2 FAIL condition for C; Strategy D is deterministic and lossless (INFO-level hardcoding only).

## Verdict summary

| Strategy | Verdict | Top severity | Rationale (one line) |
|---|---|---|---|
| **A** — word/heading-style split (L835–868) | PASS-WITH-CONCERNS | MAJOR | Splits on the lowest heading level present and promotes boundary headings correctly (file-extracted probe verified), but any pre-heading content is titled a spurious `Introduction` (L845) |
| **B** — heuristic regex split (L870–918) | PASS-WITH-CONCERNS | MAJOR | Splits English keyword/digit headings, but over-splits bare keyword paragraphs mid-prose (L715), number words are English-only so non-English novels silently fall through to C/D (S8), and boundary formatting is flattened to plain `<h1>` (L904, MINOR) |
| **C** — page-break grouping (L920–953) | **FAIL** | MAJOR | Grouping works and is lossless, but the title-from-first-block heuristic keeps that block in the body, so titled chapters show their title twice — confirmed user-visible in the final XHTML (T2-c) ⇒ plan §7.2 FAIL condition |
| **D** — single-chapter fallback (L955–967) | PASS | INFO | Deterministic, lossless single chapter; English-hardcoded placeholder (L962) and `language='en'` (L1097) are INFO-only |

## Methodology

1. **Static trace (plan §3–§4).** Every cited line was re-verified against the file at commit `fd1de4388318c9a9345fff5f7f6c447241208405` — no line drift. The §4 pseudocode was cross-checked block-by-block against source: strategy selection L779–823, `pushSection` L828–833, A L835–868, B L870–918, C L920–953, D L955–967, metadata precedence L1086–1098.
2. **Tier 1 — splitter harness (EXECUTED; primary route).** `docxImporter.ts` was bundled with the repo's own rolldown into a scratch ESM bundle and the real `splitDocxBlocksIntoChapters` was executed in Node against all 41 scenario inputs (S1–S12d). Per plan §3.5, every regex/literal used by the probes was **extracted at runtime from the source file bytes** — nothing was retyped. Also captured: the `CHAPTER_HEADING_PATTERN` probe table (57 rows, 0 mismatches vs expectations), style-name/id regex tables (27 rows, 0 mismatches), the scene-break table (13 rows, 0 mismatches), the L850–853 promotion probe built from the file-extracted template, and determinism re-runs (byte-identical output).
3. **Tier 1b — Strategy-C isolation probes (EXECUTED).** The plan's S3 input is intercepted by Strategy B before C is ever reached (both `Chapter One`/`Chapter Two` match the heading regex at L715, and B returns at L917). Five supplementary probes (S3x-1…S3x-5) therefore exercise C directly. All 5 behave as predicted for C.
4. **Tier 2 — end-to-end smoke test (EXECUTED; network was available).** jsdom was installed **into the scratch dir only**; 4 synthetic .docx files were built with the repo's jszip; the full `parseDocxToBook` was run on each; chapters, ids, hrefs, TOC and the final wrapped XHTML were inspected (T2-a…T2-d). All 4 probes passed their checks, including confirmation that `wrapInXhtml` places `section.title` in `<head><title>` only (htmlUtils.ts L795–798) — which is what makes C's title duplication body-visible.
5. **Skips:** none. No tier was skipped, the static-trace fallback route was not needed, and no plan step was skipped for code-editing reasons (the plan is verification-only; it contains no fix steps).
6. **Integrity:** no application code, config, or lockfile was modified. Every dynamic artifact (harness, bundle, fixtures, evidence JSON, report generator) lives under the scratch dir `C:\Users\pazva\AppData\Local\Temp\opencode\docx-audit/splitting/`. The only repo write is this report under `.pipeline/reports/`.

## Scenario results (S1–S12)

All scenarios call `splitDocxBlocksIntoChapters(blocks, 'My Book')` unless noted. Inputs use the plan's shorthand (`P`/`H(n,…)`/`PB`/`TITLE`/`SUB` + flags). **Actual** is the verbatim JSON returned by the real bundled splitter (tier1-results.json); **Expected** is the plan §5 expectation as recorded at harness time. 41 scenarios executed; 4 mismatches (all traced to plan-trace gaps or the documented L845 behavior — see explanations), 0 unexplained.

### S1a — H1-split document

- **Input:** H(1,'Chapter One'), P('Body text of chapter one.'), PB, H(1,'Chapter Two'), P('Body text of chapter two.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** 2 chapters; titles "Chapter One"/"Chapter Two"; each html starts with promoted <h1>...; PB absent
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Chapter One",
   "html": "<h1>Chapter One</h1>\n<p>Body text of chapter one.</p>"
  },
  {
   "title": "Chapter Two",
   "html": "<h1>Chapter Two</h1>\n<p>Body text of chapter two.</p>"
  }
 ]
}
``
- **Match:** MATCH — Splits on H1; each body starts with promoted `<h1>`; PB dropped

### S1b — H2-only document

- **Input:** H(2,'A'), P('Body a.'), H(2,'B'), P('Body b.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** 2 chapters "A"/"B"; no phantom level-1 requirement
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "A",
   "html": "<h1>A</h1>\n<p>Body a.</p>"
  },
  {
   "title": "B",
   "html": "<h1>B</h1>\n<p>Body b.</p>"
  }
 ]
}
``
- **Match:** MATCH — Lowest-level rule confirmed: H2-only doc splits on H2 (no phantom level-1 requirement)

### S1c — H3-only document

- **Input:** H(3,'Alpha'), P('Body alpha.'), H(3,'Beta'), P('Body beta.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** 2 chapters "Alpha"/"Beta"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Alpha",
   "html": "<h1>Alpha</h1>\n<p>Body alpha.</p>"
  },
  {
   "title": "Beta",
   "html": "<h1>Beta</h1>\n<p>Body beta.</p>"
  }
 ]
}
``
- **Match:** MATCH — H3-only doc splits on H3

### S2a — Unstyled heuristics — bold line without preceding break

- **Input:** P('Chapter 1'), P('Text of chapter one.'), PB, P('Prologue'), P('Text of prologue.'), P('THE NEXT DAY') [boldOnly], P('Text after the bold line.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** splits at "Chapter 1" + "Prologue" (regex L715); "THE NEXT DAY" NOT a split (prevEndedWithBreak=false); 2 chapters
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<h1>Chapter 1</h1>\n<p>Text of chapter one.</p>"
  },
  {
   "title": "Prologue",
   "html": "<h1>Prologue</h1>\n<p>Text of prologue.</p>\n<p><strong>THE NEXT DAY</strong></p>\n<p>Text after the bold line.</p>"
  }
 ]
}
``
- **Match:** MATCH — Regex splits `Chapter 1` + `Prologue`; bold `THE NEXT DAY` NOT split (prevEndedWithBreak=false) — verified

### S2b — Bold line after a page break

- **Input:** P('Chapter 1'), P('Text.'), PB, P('THE NEXT DAY') [boldOnly], P('Text two.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** splits at "Chapter 1" + "THE NEXT DAY"; 2 chapters
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<h1>Chapter 1</h1>\n<p>Text.</p>"
  },
  {
   "title": "THE NEXT DAY",
   "html": "<h1>THE NEXT DAY</h1>\n<p>Text two.</p>"
  }
 ]
}
``
- **Match:** MATCH — Bold line after PB splits via L717–725 — verified

### S2c — Centered boundary heading

- **Input:** P('Chapter 1') [centered], P('Text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** boundary html becomes plain <h1>Chapter 1</h1> — centering lost
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<h1>Chapter 1</h1>\n<p>Text.</p>"
  }
 ]
}
``
- **Match:** MATCH — Centered boundary flattened to plain `<h1>` — the expected formatting-loss concern, confirmed  |  **Severity: MINOR (F5)**

### S3a — Plan S3 input (page-break-only document)

- **Input:** P('Chapter One'), P('Text of chapter one.'), PB, P('Chapter Two'), P('Text of chapter two.'), PB, P('Long paragraph that is definitely over eighty characters in total length right here yes'), P('More text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** 3 groups; titles "Chapter One"/"Chapter Two"/"Chapter 3"; group html STILL contains its first block (duplication)
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Chapter One",
   "html": "<h1>Chapter One</h1>\n<p>Text of chapter one.</p>"
  },
  {
   "title": "Chapter Two",
   "html": "<h1>Chapter Two</h1>\n<p>Text of chapter two.</p>\n<p>Long paragraph that is definitely over eighty characters in total length right here yes</p>\n<p>More text.</p>"
  }
 ]
}
``
- **Match:** MISMATCH — plan-trace gap — B intercepts at L715 before C runs; see explanation below. Not a code defect  |  **Severity: —**

**Explanation (mismatch — plan-trace gap, not a code defect).** The plan expected Strategy C to produce 3 groups. In reality Strategy B runs first (L870–918) and both `Chapter One` and `Chapter Two` match `CHAPTER_HEADING_PATTERN` at L715, so B finds boundaries, splits, and returns at L917 — C never runs. Group 3's long paragraph has no boundary, so it merges into chapter 2. Note also that on the B path there is NO title duplication (the boundary text becomes both title and promoted `<h1>` — one visible instance). The plan's own §4 note anticipated this; probe S3x-4 (Appendix A.5) confirms a pattern-matching first block NEVER reaches C, making C's L946 pattern clause effectively dead for such blocks. C's behavior was verified instead via S3x-1…S3x-5.

### S3b — Single-group document (no breaks)

- **Input:** P('Single group text.'), P('More.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** 1 chapter titled "My Book" (fallback); C does not run
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<p>Single group text.</p>\n<p>More.</p>"
  }
 ]
}
``
- **Match:** MATCH — Single group ⇒ C skipped (L939) ⇒ D titles it `My Book`

### S4a — Single paragraph

- **Input:** P('Once upon a time, in a dark and sleepy kingdom.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** 1 chapter "My Book"; html = the paragraph
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<p>Once upon a time, in a dark and sleepy kingdom.</p>"
  }
 ]
}
``
- **Match:** MATCH — One chapter titled `My Book`; html is the paragraph

### S4b — Empty document

- **Input:** (empty)
- **Expected (plan §5):** 1 chapter "My Book"; html "<h1>My Book</h1><p>Begin writing here...</p>"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<h1>My Book</h1><p>Begin writing here...</p>"
  }
 ]
}
``
- **Match:** MATCH — Placeholder html exact; deterministic (Appendix A.7)

### S4c — PB-only document

- **Input:** PB, PB
- **Expected (plan §5):** 1 chapter "My Book"; placeholder html
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<h1>My Book</h1><p>Begin writing here...</p>"
  }
 ]
}
``
- **Match:** MATCH — PB-only ⇒ placeholder

### S5a — Frontmatter Title/Subtitle + author line

- **Input:** TITLE('My Book'), SUB('A Novel'), P('by Jane Doe'), PB, H(1,'Chapter 1'), P('Body text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** detectedTitle "My Book"; detectedAuthor "Jane Doe"; startIndex past PB; 1 chapter "Chapter 1"
- **Actual:**

```json
{
 "detectedTitle": "My Book",
 "detectedAuthor": "Jane Doe",
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<h1>Chapter 1</h1>\n<p>Body text.</p>"
  }
 ]
}
``
- **Match:** MATCH — Frontmatter stripped; detectedTitle/detectedAuthor returned; strategy A splits from `Chapter 1`

### S5b — Title-only document

- **Input:** TITLE('My Book')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** 1 chapter "My Book"; html "<p>My Book</p>"; detectedTitle "My Book"
- **Actual:**

```json
{
 "detectedTitle": "My Book",
 "chapters": [
  {
   "title": "My Book",
   "html": "<p>My Book</p>"
  }
 ]
}
``
- **Match:** MATCH — detectedTitle returned before the L772 guard; title text becomes the sole chapter body as `<p>`  |  **Severity: INFO (I4)**

### S5c — Plain unstyled title page

- **Input:** P('My Great Novel'), P('by Jane Doe'), P('Body text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** no detectedTitle; 1 chapter titled fallback "My Book"; "My Great Novel" stays body text
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<p>My Great Novel</p>\n<p>by Jane Doe</p>\n<p>Body text.</p>"
  }
 ]
}
``
- **Match:** MATCH — Unstyled title page NOT stripped; stays as body text under chapter title `My Book`  |  **Severity: INFO (I5)**

### S6 — Heading styles + literal `Chapter N` paragraphs

- **Input:** H(1,'Part One'), P('Chapter 1'), P('Body text one.'), H(1,'Part Two'), P('Chapter 2'), P('Body text two.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** strategy A only; 2 chapters "Part One"/"Part Two"; "Chapter 1"/"Chapter 2" paragraphs inline in body
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Part One",
   "html": "<h1>Part One</h1>\n<p>Chapter 1</p>\n<p>Body text one.</p>"
  },
  {
   "title": "Part Two",
   "html": "<h1>Part Two</h1>\n<p>Chapter 2</p>\n<p>Body text two.</p>"
  }
 ]
}
``
- **Match:** MATCH — Strategy A runs and returns (L867); literal `Chapter N` paragraphs stay inline — no double-splitting

### S7a — Lone-H1 book-title special case

- **Input:** H(1,'The Great Gatsby'), P('by F. Scott'), H(2,'Chapter 1'), P('Body one.'), H(2,'Chapter 2'), P('Body two.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** detectedTitle "The Great Gatsby"; detectedAuthor "F. Scott"; split on H2; 2 chapters; no chapter for the H1
- **Actual:**

```json
{
 "detectedTitle": "The Great Gatsby",
 "detectedAuthor": "F. Scott",
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<h1>Chapter 1</h1>\n<p>Body one.</p>"
  },
  {
   "title": "Chapter 2",
   "html": "<h1>Chapter 2</h1>\n<p>Body two.</p>"
  }
 ]
}
``
- **Match:** MATCH — Special case: detectedTitle `The Great Gatsby`, detectedAuthor `F. Scott`, split on H2, no chapter for the H1

### S7b — Prose paragraph before the lone H1

- **Input:** P('Some intro prose.'), H(1,'The Great Gatsby'), P('by F. Scott'), H(2,'Chapter 1'), P('Body one.'), H(2,'Chapter 2'), P('Body two.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** plan exp: split on H1, chapter titled "The Great Gatsby" (watch for spurious "Introduction" chapter from L845)
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Introduction",
   "html": "<p>Some intro prose.</p>"
  },
  {
   "title": "The Great Gatsby",
   "html": "<h1>The Great Gatsby</h1>\n<p>by F. Scott</p>\n<h2>Chapter 1</h2>\n<p>Body one.</p>\n<h2>Chapter 2</h2>\n<p>Body two.</p>"
  }
 ]
}
``
- **Match:** MISMATCH — Split-on-H1 confirmed, but a spurious `Introduction` chapter appeared (L845) exactly as the plan warned; primary expectation (single chapter) not met  |  **Severity: MAJOR (F1)**

**Explanation.** The special case correctly fails (prose before H1 ⇒ L802/L808 guards), and the split-on-H1 expectation holds — but the pre-H1 prose flushes as a chapter titled `Introduction` (L845). This is the exact spurious-title behavior the plan told us to watch for; it is recorded as finding F1 (MAJOR), and it also occurs on the B path (L899).

### S7c — Two prose blocks between H1 and first H2

- **Input:** H(1,'Book Title'), P('prose one.'), P('prose two.'), H(2,'Chapter 1'), P('Body one.'), H(2,'Chapter 2'), P('Body two.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** splitHeadingLevel=1; H2 headings become INLINE body text under one "Book Title" chapter
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Book Title",
   "html": "<h1>Book Title</h1>\n<p>prose one.</p>\n<p>prose two.</p>\n<h2>Chapter 1</h2>\n<p>Body one.</p>\n<h2>Chapter 2</h2>\n<p>Body two.</p>"
  }
 ]
}
``
- **Match:** MATCH — Special case fails (2 prose blocks) ⇒ split on H1; H2 headings inline in body

### S7d — Two H1s

- **Input:** H(1,'Part One'), P('Body one.'), H(1,'Part Two'), P('Body two.'), H(2,'Chapter 1'), P('Nested.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** 2 chapters "Part One"/"Part Two"; H2 "Chapter 1" inline in Part Two
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Part One",
   "html": "<h1>Part One</h1>\n<p>Body one.</p>"
  },
  {
   "title": "Part Two",
   "html": "<h1>Part Two</h1>\n<p>Body two.</p>\n<h2>Chapter 1</h2>\n<p>Nested.</p>"
  }
 ]
}
``
- **Match:** MATCH — Two H1s ⇒ special case fails; H2 `Chapter 1` inline in Part Two

### S8[Kapitel 1] — Multilingual — digit branch (German)

- **Input:** P('Intro prose.'), P('Kapitel 1'), P('Body text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** SPLITS -> chapters "Introduction" + "Kapitel 1"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Introduction",
   "html": "<p>Intro prose.</p>"
  },
  {
   "title": "Kapitel 1",
   "html": "<h1>Kapitel 1</h1>\n<p>Body text.</p>"
  }
 ]
}
``
- **Match:** MATCH — Digit branch splits; leading prose titled `Introduction` (F1 applies here too)  |  **Severity: MAJOR (F1)**

### S8[Kapitel Ein] — Multilingual — number word (German)

- **Input:** P('Intro prose.'), P('Kapitel Ein'), P('Body text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** NO split -> 1 chapter "My Book" (silent degradation)
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<p>Intro prose.</p>\n<p>Kapitel Ein</p>\n<p>Body text.</p>"
  }
 ]
}
``
- **Match:** MATCH — NO split — English-only number words; whole doc degrades to one chapter `My Book`  |  **Severity: MAJOR (F3)**

### S8[Kapitel Eins] — Multilingual — number word (German)

- **Input:** P('Intro prose.'), P('Kapitel Eins'), P('Body text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** NO split -> 1 chapter "My Book" (silent degradation)
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<p>Intro prose.</p>\n<p>Kapitel Eins</p>\n<p>Body text.</p>"
  }
 ]
}
``
- **Match:** MATCH — NO split — same silent degradation  |  **Severity: MAJOR (F3)**

### S8[Chapitre un] — Multilingual — number word (French)

- **Input:** P('Intro prose.'), P('Chapitre un'), P('Body text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** NO split -> 1 chapter "My Book" (silent degradation)
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<p>Intro prose.</p>\n<p>Chapitre un</p>\n<p>Body text.</p>"
  }
 ]
}
``
- **Match:** MATCH — NO split — same silent degradation  |  **Severity: MAJOR (F3)**

### S8[Chapitre 2] — Multilingual — digit branch (French)

- **Input:** P('Intro prose.'), P('Chapitre 2'), P('Body text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** SPLITS -> chapters "Introduction" + "Chapitre 2"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Introduction",
   "html": "<p>Intro prose.</p>"
  },
  {
   "title": "Chapitre 2",
   "html": "<h1>Chapitre 2</h1>\n<p>Body text.</p>"
  }
 ]
}
``
- **Match:** MATCH — Digit branch splits (French keyword); `Introduction` leading title (F1)  |  **Severity: MAJOR (F1)**

### S8[Capítulo 3] — Multilingual — digit branch (Spanish)

- **Input:** P('Intro prose.'), P('Capítulo 3'), P('Body text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** SPLITS -> chapters "Introduction" + "Capítulo 3"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Introduction",
   "html": "<p>Intro prose.</p>"
  },
  {
   "title": "Capítulo 3",
   "html": "<h1>Capítulo 3</h1>\n<p>Body text.</p>"
  }
 ]
}
``
- **Match:** MATCH — Digit branch splits (Spanish keyword); `Introduction` leading title (F1)  |  **Severity: MAJOR (F1)**

### S9a — B false positive — bare `Dedication` mid-prose

- **Input:** P('The end of chapter seven.'), P('Dedication'), P('More prose follows.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** OVER-SPLIT: chapters "Introduction" + "Dedication" even though no break/bold/center
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Introduction",
   "html": "<p>The end of chapter seven.</p>"
  },
  {
   "title": "Dedication",
   "html": "<h1>Dedication</h1>\n<p>More prose follows.</p>"
  }
 ]
}
``
- **Match:** MATCH — Over-split as predicted: bare `Dedication` line splits unconditionally (L715); preceding content titled `Introduction`  |  **Severity: MAJOR (F2)**

### S9a2 — B false positive — bare `Prologue` mid-prose

- **Input:** P('The end of chapter seven.'), P('Prologue'), P('More prose follows.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** OVER-SPLIT same shape
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Introduction",
   "html": "<p>The end of chapter seven.</p>"
  },
  {
   "title": "Prologue",
   "html": "<h1>Prologue</h1>\n<p>More prose follows.</p>"
  }
 ]
}
``
- **Match:** MATCH — Same shape with `Prologue`  |  **Severity: MAJOR (F2)**

### S9b — B false negative — comma variant

- **Input:** P('Chapter 1, Reprise'), P('Text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** no split -> 1 chapter "My Book"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<p>Chapter 1, Reprise</p>\n<p>Text.</p>"
  }
 ]
}
``
- **Match:** MATCH — `Chapter 1, Reprise` does not split (separator class excludes `,`)  |  **Severity: MINOR (F7)**

### S9b2 — B false negative — exclamation variant

- **Input:** P('Chapter 1!'), P('Text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** no split -> 1 chapter "My Book"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<p>Chapter 1!</p>\n<p>Text.</p>"
  }
 ]
}
``
- **Match:** MATCH — `Chapter 1!` does not split  |  **Severity: MINOR (F7)**

### S9c — B over-match — `Chapter MID`

- **Input:** P('Intro prose.'), P('Chapter MID'), P('Body.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** SPLITS (over-match) -> "Introduction" + "Chapter MID"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Introduction",
   "html": "<p>Intro prose.</p>"
  },
  {
   "title": "Chapter MID",
   "html": "<h1>Chapter MID</h1>\n<p>Body.</p>"
  }
 ]
}
``
- **Match:** MATCH — `Chapter MID` splits — unvalidated `[ivxlcdm]+` over-match, as predicted  |  **Severity: MINOR (F6)**

### S9d — B length gate — 95-char heading

- **Input:** P('Intro prose.'), P('Chapter 1: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx'), P('Body.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** NO split -> 1 chapter "My Book"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<p>Intro prose.</p>\n<p>Chapter 1: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx</p>\n<p>Body.</p>"
  }
 ]
}
``
- **Match:** MATCH — 95-char line rejected by the L712 gate (`> 90`) — no split

### S9e — Bold heading ending in `.` after PB

- **Input:** P('Prev text.'), PB, P('Bold heading.') [boldOnly], P('Text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** NO split -> 1 chapter "My Book"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<p>Prev text.</p>"
  },
  {
   "title": "Chapter 2",
   "html": "<p><strong>Bold heading.</strong></p>\n<p>Text.</p>"
  }
 ]
}
``
- **Match:** MISMATCH — plan-trace gap — B rejects the bold heading (L719 trailing `.`), but the PB routes the doc to C, which splits; see explanation below  |  **Severity: INFO (I9)**

**Explanation (mismatch — plan-trace gap).** The plan predicted "no split ⇒ 1 chapter", assuming a D fallback. Actual: B rejects the bold heading because it ends in `.` (L719), leaving zero B boundaries — but the document contains a pageBreak block, so Strategy C intercepts (L938, >1 non-empty group) and splits into 2 generically titled chapters. Grouping by page break is defensible and lossless; the plan's trace missed the B→C fall-through. Recorded as INFO (I9).

### S10a — Leading page breaks only

- **Input:** PB, PB, H(1,'Chapter 1'), P('Body.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** exactly 1 chapter "Chapter 1"
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<h1>Chapter 1</h1>\n<p>Body.</p>"
  }
 ]
}
``
- **Match:** MATCH — Leading PBs create NO phantom `Introduction` (L843 guard) — exactly 1 chapter

### S10b — Pre-heading content before first H1

- **Input:** P('Preface text.'), H(1,'Chapter 1'), P('Body.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** chapters "Introduction" + "Chapter 1" — MISLEADING title (no introduction semantics in source)
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Introduction",
   "html": "<p>Preface text.</p>"
  },
  {
   "title": "Chapter 1",
   "html": "<h1>Chapter 1</h1>\n<p>Body.</p>"
  }
 ]
}
``
- **Match:** MATCH — Pre-heading content titled `Introduction` — misleading, as predicted  |  **Severity: MAJOR (F1)**

### S10c — Trailing content after last heading

- **Input:** H(1,'Chapter 1'), P('Body.'), P('Trailing text.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** 1 chapter "Chapter 1" containing trailing text; L862 "Chapter N"/bookTitle branch unreachable (currentTitle always set in A)
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<h1>Chapter 1</h1>\n<p>Body.</p>\n<p>Trailing text.</p>"
  }
 ]
}
``
- **Match:** MATCH — Trailing text stays in `Chapter 1`; the L862 `Chapter N` branch is unreachable — confirmed  |  **Severity: INFO (I1)**

### S11a — Empty input (repeat)

- **Input:** (empty)
- **Expected (plan §5):** placeholder chapter
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<h1>My Book</h1><p>Begin writing here...</p>"
  }
 ]
}
``
- **Match:** MATCH — Placeholder chapter; deterministic

### S11b — All-empty blocks

- **Input:** P(''), P('')
- **Expected (plan §5):** placeholder chapter
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "My Book",
   "html": "<h1>My Book</h1><p>Begin writing here...</p>"
  }
 ]
}
``
- **Match:** MATCH — All-empty blocks ⇒ D placeholder; deterministic

### S12a — Direct outlineLvl heading

- **Input:** H(2,'Outline Styled'), P('Body.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** splits on level 2 like any heading (direct outline override L459-462 is indistinguishable downstream)
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Outline Styled",
   "html": "<h1>Outline Styled</h1>\n<p>Body.</p>"
  }
 ]
}
``
- **Match:** MATCH — Direct outlineLvl heading splits like any heading (indistinguishable downstream, as expected)

### S12b — Title-styled block mid-document

- **Input:** H(1,'Chapter 1'), P('Body.'), TITLE('Interlude'), P('More.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** 1 chapter "Chapter 1"; "Interlude" inline as <p>; NOT stripped
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<h1>Chapter 1</h1>\n<p>Body.</p>\n<p>Interlude</p>\n<p>More.</p>"
  }
 ]
}
``
- **Match:** MATCH — Mid-document TITLE block treated as ordinary content; not stripped (frontmatter scan only looks at the FIRST content block)

### S12c — Scene-break paragraph between chapters

- **Input:** H(1,'Chapter 1'), P('End of one.'), P('*'), H(1,'Chapter 2'), P('Start of two.')  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** plan hypothesis said FOLLOWING group; actual: block is appended to currentBlocks BEFORE the next-heading flush -> stays in PRECEDING chapter (verify placement, no loss)
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<h1>Chapter 1</h1>\n<p>End of one.</p>\n<hr />"
  },
  {
   "title": "Chapter 2",
   "html": "<h1>Chapter 2</h1>\n<p>Start of two.</p>"
  }
 ]
}
``
- **Match:** MISMATCH — plan hypothesis wrong — Scene-break `<hr />` stays at the end of the PRECEDING chapter (appended before the flush); placement verified, no content loss  |  **Severity: INFO (I7)**

**Explanation (mismatch — plan hypothesis).** The plan hypothesized the scene-break paragraph would land in the FOLLOWING group. Actual: in strategy A a non-heading block is appended to the current group (L856) BEFORE the next heading triggers the flush, so the `<hr />` remains at the end of the PRECEDING chapter. The plan asked to "confirm placement" — placement confirmed, no content loss anywhere.

### S12d — List items across a split

- **Input:** H(1,'One'), P('A') [ul], P('B') [ul], H(1,'Two'), P('C') [ul], P('D') [ul]  _(custom html preserved verbatim in inputs where relevant)_
- **Expected (plan §5):** chapter "One" html <ul> A B </ul>; chapter "Two" html <ul> C D </ul>
- **Actual:**

```json
{
 "chapters": [
  {
   "title": "One",
   "html": "<h1>One</h1>\n<ul>\n<li>A</li>\n<li>B</li>\n</ul>"
  },
  {
   "title": "Two",
   "html": "<h1>Two</h1>\n<ul>\n<li>C</li>\n<li>D</li>\n</ul>"
  }
 ]
}
``
- **Match:** MATCH — List runs merge into `<ul>` per chapter; a split between two list items does not corrupt grouping

## Findings

### F1 — MAJOR — Spurious `Introduction` chapter title for any pre-heading content (A: L845; B: L899)

- **Where:** `docxImporter.ts` L845 (strategy A first flush), L899 (strategy B first flush).
- **What:** When content exists before the first split boundary and carries no title of its own, the flush titles it `'Introduction'` — regardless of the source document's semantics.
- **Repro (Tier 1, verbatim):** S10b input `[P('Preface text.'), H(1,'Chapter 1'), P('Body.')]` → chapters `Introduction` (html `<p>Preface text.</p>`) + `Chapter 1`. Also S7b: prose before a lone H1 yields `Introduction` + `The Great Gatsby` (the plan's primary expectation was a single chapter). Also every S8 digit-variant row.
- **User impact:** Any manuscript with a preface/epigraph/intro paragraph before the first real heading gets a misleading `Introduction` chapter and TOC entry the author never wrote. Rubric §7.1 lists "wrong chapter titles like spurious `Introduction`" as MAJOR.
- **Related:** the final-flush equivalents (L862/L912) title untitled leading content `bookTitle` instead — a title-source asymmetry (INFO); the `Chapter ${sections.length + 1}` alternatives at all four flush sites are unreachable (I1).

### F2 — MAJOR — Strategy B over-splits on bare frontmatter keywords mid-prose (L715)

- **Where:** L715 — `CHAPTER_HEADING_PATTERN.test(text)` returns true unconditionally (the only gates are the ≤90-char limit at L712 and the scene-break exclusion at L713; no break/bold/center requirement).
- **Repro:** S9a `[P('The end of chapter seven.'), P('Dedication'), P('More prose follows.')]` → `Introduction` + `Dedication` (body starts `<h1>Dedication</h1>`). S9a2: same shape with `Prologue`.
- **User impact:** A stray standalone keyword line anywhere in a manuscript (e.g. "Dedication"/"Prologue"/"Epilogue" reused as a prose line or repeated section label) forces a chapter break AND titles the preceding content `Introduction` (compounds F1). Plan §7.2 flags this as a MAJOR-candidate over-split; confirmed.

### F3 — MAJOR — Number words are English-only: non-English number-word headings silently degrade (L66–67)

- **Where:** `CHAPTER_HEADING_PATTERN`'s number-word alternation `one|two|…|twenty` — English only. The keyword list itself is multilingual (chapter/chapitre/capítulo/capitolul/kapitel/…) and the digit branch works for all of them (S8 digit rows; T2-b for style names).
- **Repro:** S8 rows — `Kapitel 1`/`Chapitre 2`/`Capítulo 3` split; `Kapitel Ein`, `Kapitel Eins`, `Chapitre un` do NOT → the whole document becomes one chapter titled `My Book`.
- **User impact:** Unstyled (strategy-B) novels in languages that spell chapter numbers as words (German `Ein`, French `un`…) never split; the document silently falls through to C/D as a single chapter. Plan §7.2: "MAJOR for non-English novels — documents silently fall through to C/D". The word-number list caps at "twenty" as well, so `Chapter Twenty-One`-style forms miss too.

### F4 — MAJOR — Strategy C duplicates chapter titles into the chapter body; user-visible (L941–950; confirmed T2-c) ⇒ C verdict FAIL

- **Where:** L941–949 picks the group's first text block as the chapter title but never removes it from the group; `pushSection` (L950) renders the whole group. `wrapInXhtml` (htmlUtils.ts L777+) places `section.title` ONLY in `<head><title>` (L795–798), so the body is where readers see it — and the title text appears in both places.
- **Repro:** Tier 1b S3x-1 (C isolated): chapter titled `The Journey Begins` whose body still starts `<p>The Journey Begins</p>`. End-to-end T2-c final XHTML: `<title>The Journey Begins</title>` + `<body>` starting `<p>The Journey Begins</p>`.
- **User impact:** Every C-titled chapter shows its title twice (TOC/`<title>` and body). Rubric §7.1 lists "duplicate titles in body" as MAJOR; §7.2 makes confirmed user-visible duplication C's FAIL condition ⇒ **Strategy C: FAIL**. No content is lost. (The B path does NOT duplicate: boundary text becomes title and the block is replaced by a single promoted `<h1>`.)

### F5 — MINOR — Strategy B flattens boundary formatting to plain `<h1>` (L904)

- **Where:** L904 replaces the boundary block with `{ ...b, headingLevel: 1, html: `<h1>${escapeHtml(b.text)}</h1>` }` — the original bold/centering/alignment/attributes are lost.
- **Repro:** S2c: a centered `Chapter 1` (`<p style="text-align: center;">`) becomes plain `<h1>Chapter 1</h1>`.
- **Impact:** Cosmetic formatting loss on every heuristic split. Rubric §7.1: MINOR ("B's `<h1>` flattening at L904, alignment loss").

### F6 — MINOR — `[ivxlcdm]+` over-match: non-numeral uppercase tokens split (L66)

- **Where:** The roman-numeral alternative `[ivxlcdm]+` accepts any sequence of those letters with no validity check.
- **Repro:** S9c `Chapter MID` splits → `Introduction` + `Chapter MID`.
- **Impact:** Occasional false splits on headings whose "number" is an ordinary word made of i/v/x/l/c/d/m letters. Rubric §7.1 explicitly lists over-match `Chapter MID` as MINOR.

### F7 — MINOR — Strategy B false negatives: punctuation and length gates (L712, L719–721)

- **Repro:** S9b `Chapter 1, Reprise` and S9b2 `Chapter 1!` do not split (the separator class `[\s:.\-–—]` excludes `,` and `!`); S9d: a 95-char `Chapter 1: …` line does not split (L712 gate rejects `> 90`); S9e: a bold heading ending in `.` after a PB is rejected by L719 (though C then splits on the page break — see S9e explanation).
- **Impact:** Legitimate headings carrying commas/exclamations or long subtitle lines are missed; the document stays unsplit (or falls to C). Rubric §7.2: "comma/punctuation false negatives (S9b, MINOR)".

### F8 — MINOR — Strategy C generic `Chapter N` renumbering (L942)

- **Repro:** S3x-2: a group whose first block is >80 chars gets the generic title `Chapter 1`; S3x-3: a first block ending in `.` (and not pattern-matching) also gets a generic title — the punctuation gate is L946.
- **Impact:** Authorial first-line titles are replaced by generic numbering on some pages of a page-break document. Plan §7.2: MINOR.

## Concerns & INFO notes

- **I1 (INFO) — Unreachable `Chapter ${sections.length + 1}` branches (L845/L862/L899/L912).** A flush with `currentTitle === null` can only be the leading group (`sections.length === 0`), because every prior flush sets `currentTitle` (L849/L903) — so the first-flush `Chapter N` alternative never runs, and the final-flush one never runs either (a final flush with null title implies no section was ever pushed ⇒ `bookTitle`). Confirmed empirically by S10c. The plan asked to verify and say so: **it is unreachable.** Rubric: INFO.
- **I2 (INFO) — English-hardcoded placeholder.** L962 emits `<h1>…</h1><p>Begin writing here...</p>` for empty documents (S4b/S4c/S11a/S11b). Rubric: INFO.
- **I3 (INFO) — `language` hardcoded `'en'`** at L1097 (all four T2 probes report `en`). Rubric: INFO.
- **I4 (INFO) — Title-only document quirk (S5b).** `detectedTitle` is computed (L747) before the L772 guard, so a document whose only block is a Title style yields detectedTitle `My Book` AND a single chapter whose body is the title text rendered as `<p>` (title styling is not applied by `blocksToHtml`). No loss; slightly odd output.
- **I5 (INFO/concern) — Unstyled title pages are not stripped (S5c).** Only `isTitleStyle` blocks are consumed by the frontmatter scan (L743–746); a plain first line such as `My Great Novel` stays as body text, while `parseDocxToBook` may title the book from core.xml/filename (L1087–1091) — the visible first line can differ from the book title.
- **I6 (INFO/concern) — Creator precedence inversion (T2-c).** L1093–1096: a core.xml `creator` (any value not matching `user|author|admin`) beats the in-document `by …` line (`detectedAuthor`). T2-c: core `Core Creator` silently won over detected `Jane Doe`. Detected-author information is dropped whenever core.xml carries a creator.
- **I7 (INFO) — S12c placement.** The scene-break paragraph is appended to the current group before the next-heading flush, so it remains at the END of the PRECEDING chapter (the plan's hypothesis said FOLLOWING). Verified; no content loss.
- **I8 (INFO, out of audit scope) — jsdom/xmlns warning during Tier 2.** `wrapInXhtml` sets `xmlns`/`xmlns:epub` via `setAttribute` (htmlUtils.ts L824–825); jsdom's XML validation flags the resulting duplicate attribute (warn at L855), and the regex fallback (L861–880) still produced valid XHTML in all T2 probes. Tooling quirk only; no verdict impact.
- **I9 (INFO) — S9e fall-through.** B's rejection of a bold heading ending in `.` (L719) yields zero B boundaries, but the document's pageBreak blocks route it to C (L938), which splits into 2 generically titled chapters. The plan expected a single chapter; actual behavior (page-break grouping) is defensible and lossless. Plan-trace gap, not a defect.
- **NBSP/normalization (plan §3.1/§3.2 — handled).** Paragraph text is normalized at parse time: L534 `plainText.replace(/\s+/g, ' ').trim()` collapses NBSP (matched by `\s`) and strips edge whitespace BEFORE the splitter's anchored regexes run. The probe table recorded both raw and normalized matching (Appendix A.1 `normalizationDemos`): internal NBSP matches raw; leading/trailing whitespace only matches after the trim the parser already applies. No NBSP-related mismatch rows.

## Appendix A — Pattern-table ACTUAL results & probes

### A.1 — Regexes extracted verbatim from source at runtime (§3.5 rule)

All probe inputs were matched against the REAL regex objects built from source bytes — nothing retyped.

- `CHAPTER_HEADING_PATTERN` source: `/^(?:(?:chapter|chapitre|capítulo|capitulo|capitolul|kapitel|part|book|act|section)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?:[\s:.\-–—].*)?|prologue|epilogue|introduction|preface|foreword|afterword|acknowledg(?:e)?ments|dedication|appendix(?:\s+[a-z0-9]+)?)$/i`
- `SCENE_BREAK_PATTERN` source: `/^(?:\*{3,}|\*\s+\*\s+\*|-{3,}|_{3,}|~{3,}|#\s+#\s+#|•\s+•\s+•)$/`
- styleNameRegex (L261): `/^(?:heading|titre|titlu|überschrift|uberschrift|kapitel|encabezado|cabeçalho)\s*([1-6])$/`
  - raw source line: `nameLower.match(/^(?:heading|titre|titlu|überschrift|uberschrift|kapitel|encabezado|cabeçalho)\s*([1-6])$/) ||`
- styleIdRegex (L262): `/^(?:heading|titre|titlu|h)\s*([1-6])$/`
  - raw source line: `idLower.match(/^(?:heading|titre|titlu|h)\s*([1-6])$/);`

Normalization demos (NBSP / edge whitespace, plan §3.1–3.2):

```json
[
 {
  "input": "Chapter 1",
  "rawMatch": true,
  "normalizedMatch": true,
  "note": "NBSP matched by \\s even raw"
 },
 {
  "input": " Kapitel 1 ",
  "rawMatch": false,
  "normalizedMatch": true,
  "note": "leading/trailing space breaks ^$ anchor raw; trim fixes"
 }
]
```

Conclusion: parse-time normalization (L534) already collapses NBSP and trims edges before the splitter sees text; anchored patterns match post-normalization strings. No mismatches attributable to whitespace.

### A.2 — CHAPTER_HEADING_PATTERN probe table (ACTUAL, 57 rows, 0 mismatches)

| Input | Expected | Actual | Match | Note |
|---|---|---|---|---|
| "Chapter 1" | true | true | ✓ | digit branch |
| "Chapter 12" | true | true | ✓ | digit branch |
| "Chapter 100" | true | true | ✓ | digit branch |
| "CHAPTER ONE" | true | true | ✓ | english words |
| "chapter twenty-one" | true | true | ✓ | english words |
| "Chapter II" | true | true | ✓ | roman branch |
| "Chapter XII" | true | true | ✓ | roman branch |
| "Chapter LXXIX" | true | true | ✓ | roman branch |
| "Chapter MID" | true | true | ✓ | OVER-MATCH invalid roman |
| "Chapter CIVIL" | true | true | ✓ | OVER-MATCH invalid roman |
| "Chapter 1: The Return" | true | true | ✓ | separator class |
| "Chapter 1 - Homecoming" | true | true | ✓ | separator class |
| "Chapter 1. Arrival" | true | true | ✓ | separator class |
| "Chapter 1 The Beginning" | true | true | ✓ | separator class |
| "Chapter 1, Reprise" | false | false | ✓ | comma/!/ ? NOT separators |
| "Chapter 1!" | false | false | ✓ | comma/!/ ? NOT separators |
| "Chapter 1?" | false | false | ✓ | comma/!/ ? NOT separators |
| "Chapter Thirty" | false | false | ✓ |  |
| "Chapterhouse" | false | false | ✓ |  |
| "The Chapter 1" | false | false | ✓ |  |
| "Chaptering" | false | false | ✓ |  |
| "Prologue" | true | true | ✓ | bare keyword |
| "prologue" | true | true | ✓ | bare keyword |
| "Epilogue" | true | true | ✓ | bare keyword |
| "Introduction" | true | true | ✓ | bare keyword |
| "Preface" | true | true | ✓ | bare keyword |
| "Foreword" | true | true | ✓ | bare keyword |
| "Afterword" | true | true | ✓ | bare keyword |
| "Acknowledgments" | true | true | ✓ | bare keyword |
| "Acknowledgements" | true | true | ✓ | bare keyword |
| "Dedication" | true | true | ✓ | bare keyword |
| "Appendix" | true | true | ✓ | bare keyword |
| "Appendix A" | true | true | ✓ | bare keyword |
| "Appendix A1" | true | true | ✓ | bare keyword |
| "The Prologue" | false | false | ✓ | anchored |
| "Introduction to Rome" | false | false | ✓ | anchored |
| "Dedication to Mom" | false | false | ✓ | anchored |
| "Acknowledgments and Thanks" | false | false | ✓ | anchored |
| "Appendix: The Tables" | false | false | ✓ | anchored |
| "Part 3" | true | true | ✓ |  |
| "Part III" | true | true | ✓ |  |
| "Part One" | true | true | ✓ |  |
| "Book Two" | true | true | ✓ |  |
| "Act V" | true | true | ✓ |  |
| "Section 1.1" | true | true | ✓ |  |
| "Section 2" | true | true | ✓ |  |
| "Kapitel 1" | true | true | ✓ | digit/roman language-neutral |
| "Kapitel II" | true | true | ✓ | digit/roman language-neutral |
| "Chapitre 2" | true | true | ✓ | digit/roman language-neutral |
| "Capítulo 3" | true | true | ✓ | digit/roman language-neutral |
| "Capitolul 4" | true | true | ✓ | digit/roman language-neutral |
| "Kapitel Ein" | false | false | ✓ | number words ENGLISH-ONLY |
| "Kapitel Eins" | false | false | ✓ | number words ENGLISH-ONLY |
| "Chapitre un" | false | false | ✓ | number words ENGLISH-ONLY |
| "Capitulo tres" | false | false | ✓ | number words ENGLISH-ONLY |
| "Chapter" | false | false | ✓ | number required |
| "Chapter 1: xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx" | true | true | ✓ | pattern yes BUT isLikelyStandaloneHeading L712 rejects >90 chars |

### A.3 — Style-name/id regex tables (ACTUAL, 27 rows, 0 mismatches)

| Style string | Expected | Actual (level) | Match | Note |
|---|---|---|---|---|
| "heading 1" | true | true (level 1) | ✓ |  |
| "heading 2" | true | true (level 2) | ✓ |  |
| "heading 6" | true | true (level 6) | ✓ |  |
| "heading 7" | false | false | ✓ | range 1-6 only |
| "heading 0" | false | false | ✓ |  |
| "header 1" | false | false | ✓ | header not in list |
| "überschrift 1" | true | true (level 1) | ✓ | German name (lowercased by L245) |
| "uberschrift 2" | true | true (level 2) | ✓ |  |
| "kapitel 3" | true | true (level 3) | ✓ |  |
| "titre 4" | true | true (level 4) | ✓ |  |
| "titlu 5" | true | true (level 5) | ✓ |  |
| "encabezado 6" | true | true (level 6) | ✓ |  |
| "cabeçalho 1" | true | true (level 1) | ✓ |  |
| "heading 1a" | false | false | ✓ | anchored |
| "my heading 2" | false | false | ✓ |  |
| "title" | false | false | ✓ |  |
| "heading1" | true | true (level 1) | ✓ |  |
| "heading 2" | true | true (level 2) | ✓ |  |
| "h3" | true | true (level 3) | ✓ |  |
| "h 4" | true | true (level 4) | ✓ |  |
| "titre2" | true | true (level 2) | ✓ |  |
| "titre 2" | true | true (level 2) | ✓ |  |
| "titlu1" | true | true (level 1) | ✓ |  |
| "header 1" | false | false | ✓ |  |
| "head1" | false | false | ✓ |  |
| "h7" | false | false | ✓ |  |
| "h0" | false | false | ✓ |  |

Settles the plan's S8 id-regex question: `titre 2`/`titre2`/`titre 4`/`titlu1`/`überschrift 1`/`cabeçalho 1` all match — no gap there.

### A.4 — Scene-break table (ACTUAL, 13 rows, 0 mismatches)

| Input | Expected | Actual | Match |
|---|---|---|---|
| "***" | true | true | ✓ |
| "* * *" | true | true | ✓ |
| "---" | true | true | ✓ |
| "___" | true | true | ✓ |
| "~~~" | true | true | ✓ |
| "# # #" | true | true | ✓ |
| "• • •" | true | true | ✓ |
| "⁂" | false | false | ✓ |
| "✦ ✦ ✦" | false | false | ✓ |
| "— — —" | false | false | ✓ |
| "**" | false | false | ✓ |
| "* *" | false | false | ✓ |
| "## ##" | false | false | ✓ |

### A.5 — Promotion probe (L850–853), built from the file-extracted template — §3.5 transcription concern confirmed phantom

Raw source line extracted at runtime (verbatim, inside fence because it contains backticks):

```
          new RegExp(`^<h${splitHeadingLevel}(\\b[^>]*)>([\\s\\S]*)</h${splitHeadingLevel}>$`),
```

Template: `^<h${splitHeadingLevel}(\\b[^>]*)>([\\s\\S]*)</h${splitHeadingLevel}>$` → built with level 2: `^<h2(\b[^>]*)>([\s\S]*)</h2>$`

| Probe | Input | Tests | Replacement |
|---|---|---|---|
| plain | `<h2>Chapter Two</h2>` | true | `<h1>Chapter Two</h1>` |
| styled attrs preserved | `<h2 style="text-align: center;">Chapter Two</h2>` | true | `<h1 style="text-align: center;">Chapter Two</h1>` |
| level-mismatch negative control | `<h2>Chapter Two</h2>` | false (correct: false) | — |

The plan worried the harness might transcribe the promotion regex incorrectly; since the template was extracted from source bytes and eval'd, the concern does not apply. Promotion behavior is exactly as traced (whole-heading match, attrs preserved, level-locked).

### A.6 — Tier 1b: Strategy-C isolation probes (S3x-1…S3x-5), ACTUAL

**S3x-1 — C isolated: unpunctuated first lines become titles; first block RETAINED in body (repurposed, no <h1> promotion)**

- Input: `["P(\"The Journey Begins\")","P(\"Text.\")","PB","P(\"Winter Falls\")","P(\"More.\")"]`
- Expected: 2 chapters titled "The Journey Begins"/"Winter Falls"; body still starts with <p>The Journey Begins</p>
- Actual:

```json
{
 "chapters": [
  {
   "title": "The Journey Begins",
   "html": "<p>The Journey Begins</p>\n<p>Text.</p>"
  },
  {
   "title": "Winter Falls",
   "html": "<p>Winter Falls</p>\n<p>More.</p>"
  }
 ]
}
```

**S3x-2 — C >80-char first block -> generic Chapter N (length gate L945); short unpunctuated sibling still titles**

- Input: `["P(\"Long paragraph that is definitely over eighty characters in total length right here yes\")","P(\"More.\")","PB","P(\"Short end\")","P(\"Tail.\")"]`
- Expected: chapter1 title "Chapter 1" (long para kept in body); chapter2 title "Short end"
- Actual:

```json
{
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<p>Long paragraph that is definitely over eighty characters in total length right here yes</p>\n<p>More.</p>"
  },
  {
   "title": "Short end",
   "html": "<p>Short end</p>\n<p>Tail.</p>"
  }
 ]
}
```

**S3x-3 — C first block ending in "." -> generic titles (punctuation gate L946)**

- Input: `["P(\"It was a dark night.\")","P(\"Text.\")","PB","P(\"Then morning came.\")","P(\"More.\")"]`
- Expected: titles "Chapter 1"/"Chapter 2"; both first paragraphs remain in body
- Actual:

```json
{
 "chapters": [
  {
   "title": "Chapter 1",
   "html": "<p>It was a dark night.</p>\n<p>Text.</p>"
  },
  {
   "title": "Chapter 2",
   "html": "<p>Then morning came.</p>\n<p>More.</p>"
  }
 ]
}
```

**S3x-4 — Dead-clause contrast: pattern-matching first block NEVER reaches C (B intercepts via L715)**

- Input: `["P(\"Chapter One\")","P(\"Text.\")","PB","P(\"Chapter Two\")","P(\"More.\")"]`
- Expected: B splits -> promoted <h1> headings, NO generic "Chapter 3" — C L946 pattern clause unreachable
- Actual:

```json
{
 "chapters": [
  {
   "title": "Chapter One",
   "html": "<h1>Chapter One</h1>\n<p>Text.</p>"
  },
  {
   "title": "Chapter Two",
   "html": "<h1>Chapter Two</h1>\n<p>More.</p>"
  }
 ]
}
```

**S3x-5 — C flag-based grouping (L929 startsWithPageBreak / L933 endsWithPageBreak), no standalone PB blocks**

- Input: `["P(\"Start of one\")","P(\"Mid of one\")[endsWithPB]","P(\"Start of two\")[startsWithPB]","P(\"More of two\")"]`
- Expected: 2 chapters titled "Start of one"/"Start of two"
- Actual:

```json
{
 "chapters": [
  {
   "title": "Start of one",
   "html": "<p>Start of one</p>\n<p>Mid of one</p>"
  },
  {
   "title": "Start of two",
   "html": "<p>Start of two</p>\n<p>More of two</p>"
  }
 ]
}
```

All 5 match their expectations: C titles from the first block (unpunctuated, ≤80 chars, non-pattern — the L944–949 gates), falls back to generic `Chapter N` otherwise (F8), retains the first block in the body (F4), and groups on PB flags as well as standalone PB blocks (L929/L933). S3x-4 proves the L946 pattern clause is unreachable for pattern-matching blocks (B intercepts).

### A.7 — Determinism re-runs

| Scenario | Byte-identical across runs? | Sample output |
|---|---|---|
| S4b | yes | `{"chapters":[{"title":"My Book","html":"<h1>My Book</h1><p>Begin writing here...</p>"}]}` |
| S11b | yes | `{"chapters":[{"title":"My Book","html":"<h1>My Book</h1><p>Begin writing here...</p>"}]}` |
| S4c | yes | `{"chapters":[{"title":"My Book","html":"<h1>My Book</h1><p>Begin writing here...</p>"}]}` |

The splitter contains no `Date`/`Math.random`; outputs are pure functions of input.

### A.8 — Tier 2 end-to-end probes (parseDocxToBook over synthetic .docx), ACTUAL

`xhtml` is the head `<title>` + body-start excerpt captured from each produced chapter's final wrapped XHTML.

**T2-a — English "heading 1" styled docx -> strategy A e2e; filename-derived title; ids/hrefs/toc**

- File: `my-novel.docx` | metadata.title: `My Novel` | creator: `Unknown Author` | language: `en`
- Checks: EXPECT: 2 chapters "Chapter One"/"Chapter Two"; metadata.title "My Novel" (filename branch L1090); creator "Unknown Author"; language "en"; toc level 1; ids chapter-1/2; hrefs Text/chapterN.xhtml
- Chapters: `["Chapter One","Chapter Two"]` | TOC: `[{"title":"Chapter One","href":"Text/chapter1.xhtml","chapterId":"chapter-1","level":1},{"title":"Chapter Two","href":"Text/chapter2.xhtml","chapterId":"chapter-2","level":1}]`
- Final XHTML head/body excerpts (verbatim):

```json
[
 {
  "title": "Chapter One",
  "headTitle": "<title>Chapter One</title>",
  "bodyStart": "<body>\n<h1>Chapter One</h1>\n<p>Body text of chapter one.</p>\n  </body>\n</html>"
 },
 {
  "title": "Chapter Two",
  "headTitle": "<title>Chapter Two</title>",
  "bodyStart": "<body>\n<h1>Chapter Two</h1>\n<p>Body two.</p>\n  </body>\n</html>"
 }
]
```

**T2-b — German style NAME "Überschrift 1" -> L261 name-regex e2e -> strategy A splits (settles Tier-1 regex-only open question)**

- File: `roman.docx` | metadata.title: `Roman` | creator: `Unknown Author` | language: `en`
- Checks: EXPECT: 2 chapters "Erstes Kapitel"/"Zweites Kapitel" via strategy A (NOT C/D fallback)
- Chapters: `["Erstes Kapitel","Zweites Kapitel"]` | TOC: `[{"title":"Erstes Kapitel","href":"Text/chapter1.xhtml","chapterId":"chapter-1","level":1},{"title":"Zweites Kapitel","href":"Text/chapter2.xhtml","chapterId":"chapter-2","level":1}]`
- Final XHTML head/body excerpts (verbatim):

```json
[
 {
  "title": "Erstes Kapitel",
  "headTitle": "<title>Erstes Kapitel</title>",
  "bodyStart": "<body>\n<h1>Erstes Kapitel</h1>\n<p>Text eins.</p>\n  </body>\n</html>"
 },
 {
  "title": "Zweites Kapitel",
  "headTitle": "<title>Zweites Kapitel</title>",
  "bodyStart": "<body>\n<h1>Zweites Kapitel</h1>\n<p>Text zwei.</p>\n  </body>\n</html>"
 }
]
```

**T2-c — Title/Subtitle frontmatter + core.xml -> precedence chain + strategy C; duplication visibility in final xhtml**

- File: `fallback-name.docx` | metadata.title: `Detected Book Title` | creator: `Core Creator` | language: `en`
- Checks: EXPECT: metadata.title "Detected Book Title" (detectedTitle beats core "Core Title", L1088); creator "Core Creator" (core creator BEATS detectedAuthor "Jane Doe", L1093-94); chapters via C titled "The Journey Begins"/"Winter Falls"; xhtml: head <title> = chapter title AND body starts with same text as <p> (duplication)
- Chapters: `["The Journey Begins","Winter Falls"]` | TOC: `[{"title":"The Journey Begins","href":"Text/chapter1.xhtml","chapterId":"chapter-1","level":1},{"title":"Winter Falls","href":"Text/chapter2.xhtml","chapterId":"chapter-2","level":1}]`
- Final XHTML head/body excerpts (verbatim):

```json
[
 {
  "title": "The Journey Begins",
  "headTitle": "<title>The Journey Begins</title>",
  "bodyStart": "<body>\n<p>The Journey Begins</p>\n<p>It was late.</p>\n  </body>\n</html>"
 },
 {
  "title": "Winter Falls",
  "headTitle": "<title>Winter Falls</title>",
  "bodyStart": "<body>\n<p>Winter Falls</p>\n<p>Snow everywhere.</p>\n  </body>\n</html>"
 }
]
```

**T2-d — Page-break-only body -> strategy D placeholder; filename title**

- File: `empty-body.docx` | metadata.title: `Empty Body` | creator: `Unknown Author` | language: `en`
- Checks: EXPECT: 1 chapter titled "Empty Body" with placeholder html "<h1>Empty Body</h1><p>Begin writing here...</p>"
- Chapters: `["Empty Body"]` | TOC: `[{"title":"Empty Body","href":"Text/chapter1.xhtml","chapterId":"chapter-1","level":1}]`
- Final XHTML head/body excerpts (verbatim):

```json
[
 {
  "title": "Empty Body",
  "headTitle": "<title>Empty Body</title>",
  "bodyStart": "<body>\n<h1>Empty Body</h1><p>Begin writing here...</p>\n  </body>\n</html>"
 }
]
```

T2-c is the F4 smoking gun: `<title>The Journey Begins</title>` in head AND the same text as the first `<p>` of the body. T2-b proves a non-English style NAME (`Überschrift 1`) routes through strategy A end-to-end.

## Appendix B — Environment notes & skips

- **Environment:** Windows (win32), Node v22.23.3, repo commit recorded in the header.
- **Tier 1 mechanics:** `src/services/epub/docxImporter.ts` bundled to ESM with the repo's own rolldown (`docxImporter.bundle.mjs` in scratch); the harness (`harness.mjs`) imports the REAL `splitDocxBlocksIntoChapters` and builds probe regexes by extracting source substrings at runtime then eval'ing them (§3.5). Evidence: `tier1-results.json`.
- **Tier 2 mechanics:** network was available; `jsdom` was installed into the SCRATCH dir only (repo manifest/lockfile untouched); fixture .docx built with the repo's own jszip via `createRequire`; the full `parseDocxToBook` ran under jsdom in Node. Evidence: `tier2-results.json`. All scratch artifacts (harness, tier1b, tier2, bundle, fixtures, evidence JSONs, report generators) live under `C:/Users/pazva/AppData/Local/Temp/opencode/docx-audit/splitting/`; the sibling `docx-audit/flow/` dir was not touched.
- **Lint:** `npm run lint` → exit 1 with 8 errors + 102 warnings, ALL pre-existing and in unrelated files (`EpubContext.tsx` unused `_force` ×5, `libraryStorage.ts` unused `_`, tauri-codegen-assets parse errors). **Zero problems in `docxImporter.ts`.**
- **Typecheck:** `npx tsc -b` → exit 0 (safe: `*.tsbuildinfo` is gitignored; no source touched).
- **Tests:** the repo defines no test script (`package.json` has no `test` entry). `build` = `tsc -b && vite build`; since the audit changes no application code, the full build was not re-run — the `tsc -b` half passes.
- **Skipped plan steps:** none. The plan is verification-only (no fix/refactor steps), so nothing was skipped for code-editing reasons; no tier was skipped.
- **Repo hygiene:** no application code, config, manifest, or lockfile modified. Only write inside the repo: this report under `.pipeline/reports/`.

## Sign-off

- Auditor: plan-implementer | Date: 2026-12-15 | Commit audited: (see header)
- Branch: `main`. `git status --porcelain` at sign-off (proof that nothing outside `.pipeline/` was touched):

```
?? .opencode/
?? .pipeline/
```

Verdicts stand as in the summary table: **A** PASS-WITH-CONCERNS · **B** PASS-WITH-CONCERNS · **C** FAIL · **D** PASS. Overall: **Core requirement PARTIALLY MET**.
