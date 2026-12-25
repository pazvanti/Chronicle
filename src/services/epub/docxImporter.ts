import JSZip from 'jszip';
import {
  EpubAsset,
  EpubBook,
  EpubChapter,
  EpubManifestItem,
  EpubSpineItem,
  EpubTocItem,
} from '../../types/project';
import { calculateWordCount, escapeXml, injectAssetUrls, wrapInXhtml } from './htmlUtils';
import { normalizeBookIdentifier } from './epubExporter';
import { getDefaultMarkdownStyles } from './markdownImporter';

export interface DocxMetadata {
  title?: string;
  creator?: string;
  description?: string;
  subjects?: string[];
  pubdate?: string;
  language?: string;
  publisher?: string;
  rights?: string;
  identifier?: string;
}

export interface DocxChapterSection {
  title: string;
  html: string;
}

interface StyleInfo {
  styleId: string;
  name: string;
  basedOn?: string;
  outlineLvl?: number;
  type: string;
}

interface ParsedBlock {
  kind: 'paragraph' | 'table' | 'pageBreak';
  headingLevel?: number; // 1..6
  isTitleStyle?: boolean;
  isSubtitleStyle?: boolean;
  isQuoteStyle?: boolean;
  isBoldOnly?: boolean;
  isCentered?: boolean;
  isAllCaps?: boolean;
  hasBottomBorder?: boolean;
  startsWithPageBreak?: boolean;
  endsWithPageBreak?: boolean;
  listType?: 'ul' | 'ol';
  listLevel?: number;
  text: string;
  html: string;
}

interface RelsInfo {
  hyperlinks: Map<string, string>;
  images: Map<string, string>;
  externalImages: Set<string>;
}

interface NoteDefinition {
  id: string;
  html: string;
}

interface ParseContext {
  stylesMap: Map<string, StyleInfo>;
  numberingMap: Map<string, 'ul' | 'ol'>;
  rels: RelsInfo;
  imageHrefByRelId: Map<string, string>;
  footnotesById: Map<string, NoteDefinition>;
  endnotesById: Map<string, NoteDefinition>;
  pendingNotes: Array<{ marker: string; html: string }>;
  noteCounter: number;
  skippedImages: number;
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  svg: 'image/svg+xml',
  bmp: 'image/bmp',
  tif: 'image/tiff',
  tiff: 'image/tiff',
  emf: 'image/x-emf',
  wmf: 'image/x-wmf',
};

const NUMBER_WORD_ALT =
  'one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|' +
  'un|une|deux|trois|quatre|cinq|six|sept|huit|neuf|dix|onze|douze|treize|quatorze|quinze|seize|dix-sept|dix-huit|dix-neuf|vingt|' +
  'uno|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieciséis|dieciseis|diecisiete|dieciocho|diecinueve|veinte|' +
  'um|uma|dois|duas|três|quatro|cinco|seis|sete|oito|nove|dez|onze|doze|treze|catorze|quinze|dezesseis|dezessete|dezoito|dezenove|vinte|' +
  'unu|una|doi|două|doua|trei|patru|cinci|șase|sase|șapte|sapte|opt|nouă|noua|zece|unsprezece|doisprezece|treisprezece|paisprezece|cincisprezece|șaisprezece|saisprezece|șaptesprezece|saptesprezece|optsprezece|nouăsprezece|nouasprezece|douăzeci|douazeci|' +
  'eins?|zwei|drei|vier|fünf|funf|sechs|sieben|acht|neun|zehn|elf|zwölf|zwolf|dreizehn|vierzehn|fünfzehn|funfzehn|sechzehn|siebzehn|achtzehn|neunzehn|zwanzig|' +
  'due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici|diciassette|diciotto|diciannove|venti';

const ROMAN_NUMERAL_SOURCE = 'M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3})';

const NUMBERED_CHAPTER_PATTERN = new RegExp(
  `^(?:chapter|chapitre|capítulo|capitulo|capitolul|capitol|kapitel|capitolo|part|partie|parte|teil|book|livre|libro|buch|carte|act|acte|section)\\s+(?:\\d+(?:\\.\\d+)*|${NUMBER_WORD_ALT}|${ROMAN_NUMERAL_SOURCE})(?:[\\s:.,!\\-–—?].*)?$`,
  'i'
);

const BARE_SECTION_KEYWORD_PATTERN =
  /^(?:prologue|epilogue|introduction|preface|foreword|afterword|acknowledg(?:e)?ments|dedication|appendix(?:\s+[a-z0-9]+)?|prolog|epilog|prefață|prefata|introducere|préface|épilogue|prólogo|epílogo|introducción|prefácio|introdução|vorwort|nachwort|prologo|prefazione|introduzione)$/i;

const SCENE_BREAK_PATTERN = /^(?:\*{3,}|\*\s+\*\s+\*|-{3,}|_{3,}|~{3,}|#{3,}|#\s+#\s+#|•\s+•\s+•)$/;

/**
 * Checks whether a given file name or File object is a Word .docx document.
 */
export function isDocxFile(fileOrName: File | string): boolean {
  const name = (typeof fileOrName === 'string' ? fileOrName : fileOrName.name).trim().toLowerCase();
  return name.length > 5 && name.endsWith('.docx');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function isSafeHref(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
    return /^(?:https?|mailto|tel):/i.test(trimmed);
  }
  return !trimmed.startsWith('//');
}

function isValidRomanToken(token: string): boolean {
  return token.length > 0 && /^(?:M{0,3}(?:CM|CD|D?C{0,3})(?:XC|XL|L?X{0,3})(?:IX|IV|V?I{0,3}))$/i.test(token);
}

function matchesChapterHeading(text: string, allowBareKeyword: boolean): boolean {
  if (NUMBERED_CHAPTER_PATTERN.test(text)) {
    // Guard against empty roman numeral match or invalid roman tokens
    const parts = text.split(/\s+/);
    const second = (parts[1] || '').replace(/[:.,!\-–—?]+$/, '');
    if (!second) return false;
    if (/^\d+(?:\.\d+)*$/.test(second)) return true;
    if (new RegExp(`^(?:${NUMBER_WORD_ALT})$`, 'i').test(second)) return true;
    return isValidRomanToken(second);
  }
  if (allowBareKeyword && BARE_SECTION_KEYWORD_PATTERN.test(text)) {
    return true;
  }
  return false;
}

function childElements(parent: Element | null | undefined, localName?: string): Element[] {
  if (!parent) return [];
  const children = Array.from(parent.children);
  return localName ? children.filter(c => c.localName === localName) : children;
}

function firstChild(parent: Element | null | undefined, localName: string): Element | null {
  if (!parent) return null;
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.localName === localName) return child;
  }
  return null;
}

function getAttr(el: Element | null | undefined, localName: string): string | null {
  if (!el) return null;
  for (let i = 0; i < el.attributes.length; i++) {
    const attr = el.attributes[i];
    if (attr.localName === localName || attr.name === localName || attr.name.endsWith(`:${localName}`)) {
      return attr.value;
    }
  }
  return null;
}

function findDescendants(root: Element, localName: string): Element[] {
  const out: Element[] = [];
  const stack: Element[] = [root];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    for (let i = cur.children.length - 1; i >= 0; i--) {
      const child = cur.children[i];
      if (child.localName === localName) {
        out.push(child);
      }
      stack.push(child);
    }
  }
  return out;
}

function isToggleOn(propEl: Element | null): boolean {
  if (!propEl) return false;
  const val = getAttr(propEl, 'val')?.toLowerCase();
  return val !== '0' && val !== 'false' && val !== 'off';
}

function normalizeZipPath(baseDir: string, target: string): string {
  const clean = target.replace(/\\/g, '/').replace(/^\/+/, '');
  if (clean.startsWith('word/')) return clean;
  const parts = (baseDir + clean).split('/');
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      if (stack.length > 0) stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

function classifyZipLoadError(err: unknown): Error {
  const msg = err instanceof Error ? err.message : String(err || '');
  if (/end of central directory|is this a zip file/i.test(msg)) {
    return new Error(
      'This file does not appear to be a valid .docx archive. If it is a legacy .doc file, please re-save it as .docx first.'
    );
  }
  if (/corrupted zip|crc32 mismatch|uncompressed data size mismatch|end of data reached/i.test(msg)) {
    return new Error('The .docx file appears to be corrupted or incomplete and could not be read safely.');
  }
  return err instanceof Error ? err : new Error(msg || 'Failed to read .docx archive.');
}

/**
 * Parses Dublin Core metadata from docProps/core.xml if available.
 */
function parseCoreProperties(coreXml: string | undefined): DocxMetadata {
  if (!coreXml) return {};
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(coreXml, 'application/xml');
    const root = doc.documentElement;
    if (!root || doc.querySelector('parsererror')) return {};

    // Read direct children of coreProperties to avoid matching unrelated nested elements
    const getDirectText = (localName: string): string => {
      const el = firstChild(root, localName) || findDescendants(root, localName)[0];
      return el?.textContent?.trim() || '';
    };

    const title = getDirectText('title');
    const creator = getDirectText('creator');
    const description = getDirectText('description');
    const subjectRaw = getDirectText('subject');
    const createdRaw = getDirectText('created');
    const languageRaw = getDirectText('language');
    const publisher = getDirectText('publisher');
    const rights = getDirectText('rights');
    const identifier = getDirectText('identifier');

    const subjects = subjectRaw
      ? subjectRaw.split(/[,;]/).map(s => s.trim()).filter(Boolean)
      : undefined;

    const pubdateMatch = createdRaw.match(/^(\d{4}-\d{2}-\d{2})/);

    return {
      title: title || undefined,
      creator: creator || undefined,
      description: description || undefined,
      subjects,
      pubdate: pubdateMatch ? pubdateMatch[1] : undefined,
      language: languageRaw && /^[a-z]{2,3}(?:-[a-z0-9]{2,8})*$/i.test(languageRaw) ? languageRaw : undefined,
      publisher: publisher || undefined,
      rights: rights || undefined,
      identifier: identifier || undefined,
    };
  } catch {
    return {};
  }
}

/**
 * Parses word/styles.xml to map styleId -> heading level / title / quote / list semantics (including inheritance).
 */
function parseStylesMap(stylesXml: string | undefined): Map<string, StyleInfo> {
  const map = new Map<string, StyleInfo>();
  if (!stylesXml) return map;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(stylesXml, 'application/xml');
    const root = doc.documentElement;
    if (!root || doc.querySelector('parsererror')) return map;

    for (const styleEl of childElements(root, 'style')) {
      const styleId = getAttr(styleEl, 'styleId');
      if (!styleId) continue;
      const type = getAttr(styleEl, 'type') || 'paragraph';
      const nameEl = firstChild(styleEl, 'name');
      const basedOnEl = firstChild(styleEl, 'basedOn');
      const pPr = firstChild(styleEl, 'pPr');
      const outlineEl = firstChild(pPr, 'outlineLvl');
      const outlineVal = outlineEl ? parseInt(getAttr(outlineEl, 'val') || '', 10) : NaN;

      map.set(styleId, {
        styleId,
        type,
        name: (getAttr(nameEl, 'val') || styleId).trim(),
        basedOn: getAttr(basedOnEl, 'val') || undefined,
        outlineLvl: Number.isNaN(outlineVal) ? undefined : outlineVal,
      });
    }
  } catch {
    // Ignore malformed styles.xml
  }

  return map;
}

function resolveStyleSemantics(
  styleId: string | undefined,
  stylesMap: Map<string, StyleInfo>
): { headingLevel?: number; isTitle?: boolean; isSubtitle?: boolean; isQuote?: boolean; isNumberedListStyle?: boolean } {
  if (!styleId) return {};

  const visited = new Set<string>();
  let currentId: string | undefined = styleId;
  let headingLevel: number | undefined;
  let isTitle = false;
  let isSubtitle = false;
  let isQuote = false;
  let isNumberedListStyle = false;

  while (currentId && !visited.has(currentId)) {
    visited.add(currentId);
    const info = stylesMap.get(currentId);
    const nameLower = (info?.name || currentId).toLowerCase();
    const idLower = currentId.toLowerCase();

    if (nameLower === 'title' || idLower === 'title') {
      isTitle = true;
    } else if (nameLower === 'subtitle' || idLower === 'subtitle') {
      isSubtitle = true;
    } else if (nameLower.includes('quote') || idLower.includes('quote') || nameLower === 'block text') {
      isQuote = true;
    }
    if (nameLower.includes('list number') || idLower.includes('listnumber')) {
      isNumberedListStyle = true;
    }

    if (headingLevel === undefined) {
      if (info?.outlineLvl !== undefined && info.outlineLvl >= 0 && info.outlineLvl <= 5) {
        headingLevel = info.outlineLvl + 1;
      } else {
        const headingMatch =
          nameLower.match(/^(?:heading|titre|titlu|überschrift|uberschrift|kapitel|encabezado|cabeçalho)\s*([1-6])$/) ||
          idLower.match(/^(?:heading|titre|titlu|h)\s*([1-6])$/);
        if (headingMatch) {
          headingLevel = parseInt(headingMatch[1], 10);
        }
      }
    }

    currentId = info?.basedOn;
  }

  return { headingLevel, isTitle, isSubtitle, isQuote, isNumberedListStyle };
}

/**
 * Parses word/numbering.xml to distinguish bullet lists (<ul>) from ordered lists (<ol>).
 */
function parseNumberingMap(numberingXml: string | undefined): Map<string, 'ul' | 'ol'> {
  const result = new Map<string, 'ul' | 'ol'>();
  if (!numberingXml) return result;

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(numberingXml, 'application/xml');
    const root = doc.documentElement;
    if (!root || doc.querySelector('parsererror')) return result;

    const abstractFormats = new Map<string, Map<number, 'ul' | 'ol'>>();
    for (const abs of childElements(root, 'abstractNum')) {
      const absId = getAttr(abs, 'abstractNumId');
      if (!absId) continue;
      const lvlMap = new Map<number, 'ul' | 'ol'>();
      for (const lvl of childElements(abs, 'lvl')) {
        const ilvl = parseInt(getAttr(lvl, 'ilvl') || '0', 10);
        const fmtEl = firstChild(lvl, 'numFmt');
        const fmt = (getAttr(fmtEl, 'val') || '').toLowerCase();
        lvlMap.set(ilvl, fmt === 'bullet' || fmt === 'none' ? 'ul' : 'ol');
      }
      abstractFormats.set(absId, lvlMap);
    }

    for (const num of childElements(root, 'num')) {
      const numId = getAttr(num, 'numId');
      const absRef = getAttr(firstChild(num, 'abstractNumId'), 'val');
      if (!numId || !absRef) continue;
      const lvlMap = abstractFormats.get(absRef);
      if (!lvlMap) continue;
      for (const [ilvl, kind] of lvlMap.entries()) {
        result.set(`${numId}:${ilvl}`, kind);
      }
    }
  } catch {
    // Ignore malformed numbering.xml
  }

  return result;
}

/**
 * Parses word/_rels/document.xml.rels for external hyperlinks and embedded image paths.
 */
function parseDocumentRels(relsXml: string | undefined): RelsInfo {
  const hyperlinks = new Map<string, string>();
  const images = new Map<string, string>();
  const externalImages = new Set<string>();
  if (!relsXml) return { hyperlinks, images, externalImages };

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(relsXml, 'application/xml');
    const root = doc.documentElement;
    if (!root || doc.querySelector('parsererror')) return { hyperlinks, images, externalImages };

    for (const rel of childElements(root, 'Relationship')) {
      const id = getAttr(rel, 'Id');
      const type = getAttr(rel, 'Type') || '';
      const target = getAttr(rel, 'Target') || '';
      const mode = getAttr(rel, 'TargetMode') || '';
      if (!id || !target) continue;

      if (type.endsWith('/hyperlink') && mode.toLowerCase() === 'external') {
        hyperlinks.set(id, target);
      } else if (type.endsWith('/image')) {
        if (mode.toLowerCase() === 'external') {
          externalImages.add(id);
        } else {
          images.set(id, normalizeZipPath('word/', target));
        }
      }
    }
  } catch {
    // Ignore malformed rels
  }

  return { hyperlinks, images, externalImages };
}

/**
 * Extracts embedded drawing/pict image and textbox elements, handling mc:AlternateContent wrappers.
 */
function parseVisualContainer(
  containerEl: Element,
  ctx: ParseContext
): string {
  // Check for textboxes inside drawing/pict
  const txbx = findDescendants(containerEl, 'txbxContent')[0];
  if (txbx) {
    const innerEls = collectBodyElements(txbx);
    const innerBlocks = innerEls.map(el =>
      el.localName === 'tbl' ? parseTable(el, ctx) : parseParagraph(el, ctx)
    );
    return blocksToHtml(innerBlocks);
  }

  const blip = findDescendants(containerEl, 'blip')[0];
  const imageData = findDescendants(containerEl, 'imagedata')[0];
  const relId =
    (blip && (getAttr(blip, 'embed') || getAttr(blip, 'link'))) ||
    (imageData && getAttr(imageData, 'id'));

  if (!relId) return '';

  if (ctx.rels.externalImages.has(relId)) {
    ctx.skippedImages++;
    return '';
  }

  const assetHref = ctx.imageHrefByRelId.get(relId);
  if (!assetHref) {
    ctx.skippedImages++;
    return '';
  }

  const docPr = findDescendants(containerEl, 'docPr')[0];
  const cNvPr = findDescendants(containerEl, 'cNvPr')[0];
  const alt =
    getAttr(docPr, 'descr') ||
    getAttr(docPr, 'title') ||
    getAttr(cNvPr, 'descr') ||
    getAttr(cNvPr, 'title') ||
    '';
  return `<img src="../${escapeHtml(assetHref)}" alt="${escapeHtml(alt)}" />`;
}

/**
 * Converts a single w:r element to HTML and tracks whether it contains bold/page breaks.
 */
function parseRun(
  runEl: Element,
  ctx: ParseContext
): { html: string; text: string; isBold: boolean; hasPageBreak: boolean } {
  const rPr = firstChild(runEl, 'rPr');
  const isBold = isToggleOn(firstChild(rPr, 'b'));
  const isItalic = isToggleOn(firstChild(rPr, 'i'));
  const uEl = firstChild(rPr, 'u');
  const isUnderline = Boolean(uEl && (getAttr(uEl, 'val')?.toLowerCase() || 'single') !== 'none');
  const isStrike = isToggleOn(firstChild(rPr, 'strike')) || isToggleOn(firstChild(rPr, 'dstrike'));
  const vertVal = getAttr(firstChild(rPr, 'vertAlign'), 'val')?.toLowerCase();
  const rStyleVal = getAttr(firstChild(rPr, 'rStyle'), 'val')?.toLowerCase() || '';
  const rFonts = firstChild(rPr, 'rFonts');
  const fontName = (getAttr(rFonts, 'ascii') || getAttr(rFonts, 'hAnsi') || '').toLowerCase();
  const isCode =
    rStyleVal.includes('code') ||
    /courier|consolas|monaco|menlo|jetbrains|fira\s*code|monospace/.test(fontName);

  let rawHtml = '';
  let plainText = '';
  let hasPageBreak = false;

  for (const child of childElements(runEl)) {
    const tag = child.localName;
    if (tag === 't' || tag === 'delText') {
      const txt = child.textContent || '';
      plainText += txt;
      rawHtml += escapeHtml(txt);
    } else if (tag === 'br') {
      const brType = getAttr(child, 'type')?.toLowerCase();
      if (brType === 'page') {
        hasPageBreak = true;
      } else {
        plainText += '\n';
        rawHtml += '<br />';
      }
    } else if (tag === 'cr') {
      plainText += '\n';
      rawHtml += '<br />';
    } else if (tag === 'tab') {
      plainText += ' ';
      rawHtml += '&#160;&#160;&#160;&#160;';
    } else if (tag === 'noBreakHyphen') {
      plainText += '-';
      rawHtml += '-';
    } else if (tag === 'softHyphen') {
      rawHtml += '&#173;';
    } else if (tag === 'drawing' || tag === 'pict') {
      rawHtml += parseVisualContainer(child, ctx);
    } else if (tag === 'AlternateContent') {
      const choice = firstChild(child, 'Choice');
      const fallback = firstChild(child, 'Fallback');
      const visualTarget =
        (choice && (firstChild(choice, 'drawing') || firstChild(choice, 'pict'))) ||
        (fallback && (firstChild(fallback, 'drawing') || firstChild(fallback, 'pict')));
      if (visualTarget) {
        rawHtml += parseVisualContainer(visualTarget, ctx);
      }
    } else if (tag === 'footnoteReference' || tag === 'endnoteReference') {
      const noteId = getAttr(child, 'id');
      const noteMap = tag === 'footnoteReference' ? ctx.footnotesById : ctx.endnotesById;
      const noteDef = noteId ? noteMap.get(noteId) : undefined;
      if (noteDef && noteDef.html) {
        ctx.noteCounter++;
        const marker = String(ctx.noteCounter);
        ctx.pendingNotes.push({ marker, html: noteDef.html });
        rawHtml += `<sup>[${marker}]</sup>`;
      }
    }
  }

  if (!rawHtml) {
    return { html: '', text: '', isBold, hasPageBreak };
  }

  let formatted = rawHtml;
  if (isCode) formatted = `<code>${formatted}</code>`;
  if (vertVal === 'superscript') formatted = `<sup>${formatted}</sup>`;
  else if (vertVal === 'subscript') formatted = `<sub>${formatted}</sub>`;
  if (isStrike) formatted = `<s>${formatted}</s>`;
  if (isUnderline) formatted = `<u>${formatted}</u>`;
  if (isItalic) formatted = `<em>${formatted}</em>`;
  if (isBold) formatted = `<strong>${formatted}</strong>`;

  return { html: formatted, text: plainText, isBold, hasPageBreak };
}

/**
 * Recursively processes children of w:p (runs, hyperlinks, w:ins, w:fldSimple, w:smartTag, w:sdt).
 */
function processParagraphChildren(
  containerEl: Element,
  ctx: ParseContext,
  state: {
    innerHtml: string;
    plainText: string;
    hasContentBeforePageBreak: boolean;
    startsWithPageBreak: boolean;
    endsWithPageBreak: boolean;
    allRunsBold: boolean;
    sawTextRun: boolean;
  }
): void {
  for (const child of childElements(containerEl)) {
    const tag = child.localName;
    if (tag === 'r') {
      const run = parseRun(child, ctx);
      if (run.hasPageBreak) {
        if (!state.hasContentBeforePageBreak && !state.plainText.trim() && !state.innerHtml) {
          state.startsWithPageBreak = true;
        } else {
          state.endsWithPageBreak = true;
        }
      }
      if (run.text.trim()) {
        state.sawTextRun = true;
        state.hasContentBeforePageBreak = true;
        if (!run.isBold) state.allRunsBold = false;
      }
      state.innerHtml += run.html;
      state.plainText += run.text;
    } else if (tag === 'hyperlink') {
      const rId = getAttr(child, 'id');
      const rawUrl = rId ? ctx.rels.hyperlinks.get(rId) : undefined;
      const safeUrl = rawUrl && isSafeHref(rawUrl) ? rawUrl : undefined;
      const subState = {
        innerHtml: '',
        plainText: '',
        hasContentBeforePageBreak: state.hasContentBeforePageBreak,
        startsWithPageBreak: false,
        endsWithPageBreak: false,
        allRunsBold: true,
        sawTextRun: false,
      };
      processParagraphChildren(child, ctx, subState);
      state.plainText += subState.plainText;
      if (subState.sawTextRun) {
        state.sawTextRun = true;
        state.hasContentBeforePageBreak = true;
        if (!subState.allRunsBold) state.allRunsBold = false;
      }
      if (safeUrl && subState.innerHtml) {
        state.innerHtml += `<a href="${escapeHtml(safeUrl)}">${subState.innerHtml}</a>`;
      } else {
        state.innerHtml += subState.innerHtml;
      }
    } else if (tag === 'ins' || tag === 'fldSimple' || tag === 'smartTag') {
      processParagraphChildren(child, ctx, state);
    } else if (tag === 'sdt') {
      const sdtContent = firstChild(child, 'sdtContent');
      if (sdtContent) processParagraphChildren(sdtContent, ctx, state);
    }
    // Deliberately skip w:del, w:instrText, w:delInstrText, w:pPr
  }
}

/**
 * Parses a w:p element into a structured block.
 */
function parseParagraph(pEl: Element, ctx: ParseContext): ParsedBlock {
  const pPr = firstChild(pEl, 'pPr');
  const styleId = getAttr(firstChild(pPr, 'pStyle'), 'val') || undefined;
  const semantics = resolveStyleSemantics(styleId, ctx.stylesMap);

  const directOutlineEl = firstChild(pPr, 'outlineLvl');
  const directOutline = directOutlineEl ? parseInt(getAttr(directOutlineEl, 'val') || '', 10) : NaN;
  const headingLevel =
    !Number.isNaN(directOutline) && directOutline >= 0 && directOutline <= 5
      ? directOutline + 1
      : semantics.headingLevel;

  const jcVal = getAttr(firstChild(pPr, 'jc'), 'val')?.toLowerCase();
  const isCentered = jcVal === 'center';
  const hasPageBreakBefore = Boolean(firstChild(pPr, 'pageBreakBefore'));
  const pBdr = firstChild(pPr, 'pBdr');
  const hasBottomBorder = Boolean(firstChild(pBdr, 'bottom'));

  // List numbering
  const numPr = firstChild(pPr, 'numPr');
  let listType: 'ul' | 'ol' | undefined;
  let listLevel: number | undefined;
  if (numPr && headingLevel === undefined) {
    const numId = getAttr(firstChild(numPr, 'numId'), 'val');
    const ilvl = parseInt(getAttr(firstChild(numPr, 'ilvl'), 'val') || '0', 10);
    if (numId && numId !== '0') {
      listType =
        ctx.numberingMap.get(`${numId}:${ilvl}`) ||
        ctx.numberingMap.get(`${numId}:0`) ||
        (semantics.isNumberedListStyle ? 'ol' : 'ul');
      listLevel = Math.max(0, ilvl);
    }
  }

  const state = {
    innerHtml: '',
    plainText: '',
    hasContentBeforePageBreak: false,
    startsWithPageBreak: hasPageBreakBefore,
    endsWithPageBreak: false,
    allRunsBold: true,
    sawTextRun: false,
  };

  processParagraphChildren(pEl, ctx, state);

  const trimmedText = state.plainText.replace(/\s+/g, ' ').trim();

  // Standalone page break paragraph with no text/images
  if (!trimmedText && !state.innerHtml && (state.startsWithPageBreak || state.endsWithPageBreak)) {
    return { kind: 'pageBreak', startsWithPageBreak: true, text: '', html: '' };
  }

  // Horizontal rule / scene break
  if (
    (!trimmedText && !state.innerHtml && hasBottomBorder) ||
    SCENE_BREAK_PATTERN.test(trimmedText)
  ) {
    return {
      kind: 'paragraph',
      startsWithPageBreak: state.startsWithPageBreak,
      endsWithPageBreak: state.endsWithPageBreak,
      text: trimmedText,
      html: '<hr />',
    };
  }

  const alignStyle =
    jcVal === 'center' || jcVal === 'right' || jcVal === 'both'
      ? ` style="text-align: ${jcVal === 'both' ? 'justify' : jcVal};"`
      : '';

  let html = '';
  if (state.innerHtml) {
    if (headingLevel !== undefined) {
      html = `<h${headingLevel}${alignStyle}>${state.innerHtml}</h${headingLevel}>`;
    } else if (listType) {
      html = `<li>${state.innerHtml}</li>`;
    } else if (semantics.isQuote) {
      html = `<blockquote><p${alignStyle}>${state.innerHtml}</p></blockquote>`;
    } else {
      html = `<p${alignStyle}>${state.innerHtml}</p>`;
    }
  }

  const isAllCaps =
    Boolean(trimmedText) &&
    /[A-Z]/.test(trimmedText) &&
    trimmedText === trimmedText.toUpperCase();

  return {
    kind: 'paragraph',
    headingLevel,
    isTitleStyle: semantics.isTitle,
    isSubtitleStyle: semantics.isSubtitle,
    isQuoteStyle: semantics.isQuote,
    isBoldOnly: state.sawTextRun && state.allRunsBold,
    isCentered,
    isAllCaps,
    hasBottomBorder,
    startsWithPageBreak: state.startsWithPageBreak,
    endsWithPageBreak: state.endsWithPageBreak,
    listType,
    listLevel,
    text: trimmedText,
    html,
  };
}

/**
 * Converts a w:tbl element into a semantic HTML table, supporting nested tables, colspan (gridSpan), and rowspan (vMerge).
 */
function parseTable(tblEl: Element, ctx: ParseContext): ParsedBlock {
  const rowEls = childElements(tblEl, 'tr');
  if (rowEls.length === 0) {
    return { kind: 'table', text: '', html: '' };
  }

  interface CellModel {
    tag: 'th' | 'td';
    colspan: number;
    rowspan: number;
    bodyHtml: string;
    skip: boolean;
  }

  const grid: CellModel[][] = [];
  const plainParts: string[] = [];
  const activeVerticalStarts = new Map<number, CellModel>();

  rowEls.forEach((trEl, rowIndex) => {
    const trPr = firstChild(trEl, 'trPr');
    const isHeaderRow = Boolean(firstChild(trPr, 'tblHeader')) || (rowIndex === 0 && rowEls.length > 1);
    const cellTag: 'th' | 'td' = isHeaderRow ? 'th' : 'td';
    const rowCells: CellModel[] = [];
    let colIdx = 0;

    for (const tcEl of childElements(trEl, 'tc')) {
      const tcPr = firstChild(tcEl, 'tcPr');
      const spanVal = parseInt(getAttr(firstChild(tcPr, 'gridSpan'), 'val') || '1', 10);
      const colspan = Number.isNaN(spanVal) || spanVal < 1 ? 1 : spanVal;

      const vMergeEl = firstChild(tcPr, 'vMerge');
      const vMergeVal = vMergeEl ? (getAttr(vMergeEl, 'val')?.toLowerCase() || 'continue') : null;

      if (vMergeVal === 'continue') {
        const origin = activeVerticalStarts.get(colIdx);
        if (origin) {
          origin.rowspan += 1;
          rowCells.push({ tag: cellTag, colspan, rowspan: 1, bodyHtml: '', skip: true });
          colIdx += colspan;
          continue;
        }
      }

      const innerEls = collectBodyElements(tcEl);
      const cellBlocks = innerEls
        .map(el => (el.localName === 'tbl' ? parseTable(el, ctx) : parseParagraph(el, ctx)))
        .filter(b => b.html || b.text);
      const cellText = cellBlocks.map(b => b.text).filter(Boolean).join(' ');
      if (cellText) plainParts.push(cellText);
      const bodyHtml = blocksToHtml(cellBlocks);

      const cellModel: CellModel = {
        tag: cellTag,
        colspan,
        rowspan: 1,
        bodyHtml: bodyHtml || '&#160;',
        skip: false,
      };
      if (vMergeVal === 'restart') {
        for (let c = 0; c < colspan; c++) {
          activeVerticalStarts.set(colIdx + c, cellModel);
        }
      } else {
        for (let c = 0; c < colspan; c++) {
          activeVerticalStarts.delete(colIdx + c);
        }
      }
      rowCells.push(cellModel);
      colIdx += colspan;
    }

    grid.push(rowCells);
  });

  const headerRowsHtml: string[] = [];
  const bodyRowsHtml: string[] = [];
  const hasHeaderSpanIntoBody = Boolean(grid[0]?.some(c => !c.skip && c.rowspan > 1));

  grid.forEach((rowCells, rowIndex) => {
    const isHeaderRow =
      !hasHeaderSpanIntoBody &&
      rowCells.some(c => !c.skip && c.tag === 'th') &&
      bodyRowsHtml.length === 0 &&
      rowIndex === 0;
    const cellTagOverride = hasHeaderSpanIntoBody && rowIndex === 0 ? 'td' : null;
    const cellsHtml = rowCells
      .filter(c => !c.skip)
      .map(c => {
        const tag = cellTagOverride || c.tag;
        const colAttr = c.colspan > 1 ? ` colspan="${c.colspan}"` : '';
        const rowAttr = c.rowspan > 1 ? ` rowspan="${c.rowspan}"` : '';
        return `  <${tag}${colAttr}${rowAttr}>${c.bodyHtml}</${tag}>`;
      })
      .join('\n');

    if (!cellsHtml) return;
    const rowHtml = `<tr>\n${cellsHtml}\n</tr>`;
    if (isHeaderRow) {
      headerRowsHtml.push(rowHtml);
    } else {
      bodyRowsHtml.push(rowHtml);
    }
  });

  let tableHtml = '<table>\n';
  if (headerRowsHtml.length > 0) {
    tableHtml += `<thead>\n${headerRowsHtml.join('\n')}\n</thead>\n`;
  }
  if (bodyRowsHtml.length > 0) {
    tableHtml += `<tbody>\n${bodyRowsHtml.join('\n')}\n</tbody>\n`;
  }
  tableHtml += '</table>';

  return {
    kind: 'table',
    text: plainParts.join(' '),
    html: tableHtml,
  };
}

/**
 * Unwraps w:body / w:tc / w:txbxContent children (including w:sdt structured document tags) in document order.
 */
function collectBodyElements(container: Element): Element[] {
  const out: Element[] = [];
  for (const child of childElements(container)) {
    if (child.localName === 'p' || child.localName === 'tbl') {
      out.push(child);
    } else if (child.localName === 'sdt') {
      const sdtContent = firstChild(child, 'sdtContent');
      if (sdtContent) {
        out.push(...collectBodyElements(sdtContent));
      }
    }
  }
  return out;
}

/**
 * Serializes a sequence of ParsedBlocks into clean HTML, building properly nested <ul> / <ol> lists from listLevel.
 */
function blocksToHtml(blocks: ParsedBlock[]): string {
  const out: string[] = [];
  let i = 0;

  while (i < blocks.length) {
    const block = blocks[i];
    if (!block.html) {
      i++;
      continue;
    }

    if (block.listType) {
      const stack: Array<{ tag: 'ul' | 'ol'; level: number; items: string[] }> = [];

      const closeTop = () => {
        const closed = stack.pop();
        if (!closed || closed.items.length === 0) return;
        const listHtml = `<${closed.tag}>\n${closed.items.join('\n')}\n</${closed.tag}>`;
        if (stack.length > 0) {
          const parentItems = stack[stack.length - 1].items;
          if (parentItems.length > 0) {
            const lastIdx = parentItems.length - 1;
            parentItems[lastIdx] = parentItems[lastIdx].replace(/<\/li>$/, `\n${listHtml}\n</li>`);
          } else {
            parentItems.push(`<li>${listHtml}</li>`);
          }
        } else {
          out.push(listHtml);
        }
      };

      while (i < blocks.length && blocks[i].listType) {
        const cur = blocks[i];
        if (!cur.html) {
          i++;
          continue;
        }
        const tag = cur.listType!;
        const lvl = cur.listLevel ?? 0;

        while (stack.length > 0 && stack[stack.length - 1].level > lvl) {
          closeTop();
        }
        if (stack.length > 0 && stack[stack.length - 1].level === lvl && stack[stack.length - 1].tag !== tag) {
          closeTop();
        }
        if (stack.length === 0 || stack[stack.length - 1].level < lvl) {
          stack.push({ tag, level: lvl, items: [] });
        }
        stack[stack.length - 1].items.push(cur.html);
        i++;
      }

      while (stack.length > 0) {
        closeTop();
      }
      continue;
    }

    out.push(block.html);
    i++;
  }

  return out.join('\n');
}

function isLikelyStandaloneHeading(
  block: ParsedBlock,
  precededByBreak: boolean,
  isFirstContentBlock: boolean
): boolean {
  if (block.kind !== 'paragraph') return false;
  const text = block.text;
  if (!text || text.length > 90) return false;
  if (SCENE_BREAK_PATTERN.test(text)) return false;

  const hasBoundaryStyling =
    precededByBreak ||
    isFirstContentBlock ||
    Boolean(block.isBoldOnly || block.isCentered || block.isAllCaps);

  if (matchesChapterHeading(text, false)) {
    return true;
  }

  // Bare section keywords ("Prologue", "Dedication", etc.) require boundary context so mid-prose lines don't split
  if (matchesChapterHeading(text, true) && hasBoundaryStyling) {
    return true;
  }

  if (
    precededByBreak &&
    !text.endsWith('.') &&
    !text.endsWith(',') &&
    !text.endsWith(';') &&
    (block.isBoldOnly || block.isCentered || block.isAllCaps)
  ) {
    return true;
  }

  return false;
}

function promoteBlockToH1(block: ParsedBlock): ParsedBlock {
  if (block.headingLevel !== undefined) {
    const promoted = block.html.replace(
      new RegExp(`^<h${block.headingLevel}(\\b[^>]*)>([\\s\\S]*)</h${block.headingLevel}>$`),
      '<h1$1>$2</h1>'
    );
    return { ...block, headingLevel: 1, html: promoted };
  }
  const inner = block.html
    .replace(/^<p(\b[^>]*)>([\s\S]*)<\/p>$/, '$2')
    .trim();
  const styleMatch = block.html.match(/^<p(\s+style="[^"]*")>/);
  const styleAttr = styleMatch ? styleMatch[1] : '';
  return {
    ...block,
    headingLevel: 1,
    html: `<h1${styleAttr}>${inner || escapeHtml(block.text)}</h1>`,
  };
}

/**
 * Detects book title, optional author line, and splits ParsedBlocks into chapters cleanly.
 */
export function splitDocxBlocksIntoChapters(
  blocks: ParsedBlock[],
  fallbackTitle: string
): { detectedTitle?: string; detectedAuthor?: string; chapters: DocxChapterSection[] } {
  let detectedTitle: string | undefined;
  let detectedAuthor: string | undefined;
  let startIndex = 0;

  // 1. Check top paragraphs for explicit Word Title / Subtitle / "by Author" frontmatter
  let idx = 0;
  while (idx < blocks.length && !blocks[idx].text && !blocks[idx].html) {
    idx++;
  }
  if (idx < blocks.length && blocks[idx].isTitleStyle && blocks[idx].text) {
    detectedTitle = blocks[idx].text;
    idx++;
    while (idx < blocks.length) {
      const next = blocks[idx];
      if (!next.text && !next.html) {
        idx++;
        continue;
      }
      if (next.kind === 'pageBreak') {
        idx++;
        break;
      }
      if (next.isSubtitleStyle) {
        idx++;
        continue;
      }
      const byMatch = next.text.match(/^by\s+(.{2,60})$/i);
      if (byMatch) {
        detectedAuthor = byMatch[1].trim();
        idx++;
        continue;
      }
      break;
    }
    // Only strip the frontmatter title block if there is remaining content after it
    if (blocks.slice(idx).some(b => b.text.trim() || b.html)) {
      startIndex = idx;
    }
  }

  let workingBlocks = blocks.slice(startIndex);

  // 2. Check heading levels present in the remaining document
  const headingCounts = new Map<number, number>();
  for (const b of workingBlocks) {
    if (b.headingLevel !== undefined && b.text) {
      headingCounts.set(b.headingLevel, (headingCounts.get(b.headingLevel) || 0) + 1);
    }
  }

  let splitHeadingLevel: number | undefined;
  const sortedLevels = Array.from(headingCounts.keys()).sort((a, b) => a - b);

  if (sortedLevels.length > 0) {
    const topLevel = sortedLevels[0];
    const topCount = headingCounts.get(topLevel) || 0;

    // Special case: a single H1 book title right at the top followed by 2+ H2 chapters
    if (
      topLevel === 1 &&
      topCount === 1 &&
      (headingCounts.get(2) || 0) >= 2 &&
      !detectedTitle
    ) {
      const firstH1Idx = workingBlocks.findIndex(b => b.headingLevel === 1 && b.text);
      const beforeFirstH1 = workingBlocks.slice(0, firstH1Idx).some(b => b.text.trim() || b.html);
      const firstH2Idx = workingBlocks.findIndex(b => b.headingLevel === 2 && b.text);
      const proseBetween = workingBlocks
        .slice(firstH1Idx + 1, firstH2Idx)
        .filter(b => b.text && !b.isSubtitleStyle && !/^by\s+/i.test(b.text));

      if (!beforeFirstH1 && proseBetween.length <= 1) {
        detectedTitle = workingBlocks[firstH1Idx].text;
        const afterH1 = workingBlocks.slice(firstH1Idx + 1);
        const byLine = afterH1.find(b => b.text && /^by\s+(.{2,60})$/i.test(b.text));
        if (byLine && !detectedAuthor) {
          detectedAuthor = byLine.text.replace(/^by\s+/i, '').trim();
        }
        workingBlocks = workingBlocks.slice(firstH2Idx);
        splitHeadingLevel = 2;
      } else {
        splitHeadingLevel = topLevel;
      }
    } else {
      splitHeadingLevel = topLevel;
    }
  }

  const sections: DocxChapterSection[] = [];
  const bookTitle = detectedTitle || fallbackTitle;

  const pushSection = (title: string, secBlocks: ParsedBlock[]) => {
    const html = blocksToHtml(secBlocks);
    if (html.trim() || title) {
      sections.push({ title, html: html || `<h1>${escapeHtml(title)}</h1>` });
    }
  };

  // Strategy A: Split on Word heading styles
  if (splitHeadingLevel !== undefined) {
    let currentTitle: string | null = null;
    let currentBlocks: ParsedBlock[] = [];

    for (const block of workingBlocks) {
      if (block.kind === 'pageBreak') continue;
      if (block.headingLevel === splitHeadingLevel && block.text) {
        if (currentTitle !== null || currentBlocks.some(b => b.text.trim() || /<(?:img|hr|table)\b/i.test(b.html))) {
          pushSection(
            currentTitle || (sections.length === 0 ? 'Front Matter' : `Chapter ${sections.length + 1}`),
            currentBlocks
          );
        }
        currentTitle = block.text;
        currentBlocks = [promoteBlockToH1(block)];
      } else {
        currentBlocks.push(block);
      }
    }

    if (currentTitle !== null || currentBlocks.some(b => b.text.trim() || /<(?:img|hr|table)\b/i.test(b.html))) {
      pushSection(
        currentTitle || (sections.length === 0 ? bookTitle : `Chapter ${sections.length + 1}`),
        currentBlocks
      );
    }

    return { detectedTitle, detectedAuthor, chapters: sections };
  }

  // Strategy B: Heuristic chapter headings
  const firstContentIdx = workingBlocks.findIndex(b => b.kind !== 'pageBreak' && (b.text.trim() || b.html));
  const heuristicSplitIndices: number[] = [];
  let prevEndedWithBreak = true;
  for (let i = 0; i < workingBlocks.length; i++) {
    const b = workingBlocks[i];
    if (b.kind === 'pageBreak') {
      prevEndedWithBreak = true;
      continue;
    }
    const precededByBreak = prevEndedWithBreak || Boolean(b.startsWithPageBreak);
    if (isLikelyStandaloneHeading(b, precededByBreak, i === firstContentIdx)) {
      heuristicSplitIndices.push(i);
    }
    if (b.text || b.html) {
      prevEndedWithBreak = Boolean(b.endsWithPageBreak);
    }
  }

  if (heuristicSplitIndices.length > 0) {
    const splitSet = new Set(heuristicSplitIndices);
    let currentTitle: string | null = null;
    let currentBlocks: ParsedBlock[] = [];

    for (let i = 0; i < workingBlocks.length; i++) {
      const b = workingBlocks[i];
      if (b.kind === 'pageBreak') continue;
      if (splitSet.has(i)) {
        if (currentTitle !== null || currentBlocks.some(x => x.text.trim() || /<(?:img|hr|table)\b/i.test(x.html))) {
          pushSection(
            currentTitle || (sections.length === 0 ? 'Front Matter' : `Chapter ${sections.length + 1}`),
            currentBlocks
          );
        }
        currentTitle = b.text;
        currentBlocks = [promoteBlockToH1(b)];
      } else {
        currentBlocks.push(b);
      }
    }

    if (currentTitle !== null || currentBlocks.some(x => x.text.trim() || /<(?:img|hr|table)\b/i.test(x.html))) {
      pushSection(
        currentTitle || (sections.length === 0 ? bookTitle : `Chapter ${sections.length + 1}`),
        currentBlocks
      );
    }

    return { detectedTitle, detectedAuthor, chapters: sections };
  }

  // Strategy C: Split on explicit page breaks if document has multiple substantial sections
  const pageGroups: ParsedBlock[][] = [[]];
  for (const b of workingBlocks) {
    if (b.kind === 'pageBreak') {
      if (pageGroups[pageGroups.length - 1].some(x => x.text.trim() || x.html)) {
        pageGroups.push([]);
      }
      continue;
    }
    if (b.startsWithPageBreak && pageGroups[pageGroups.length - 1].some(x => x.text.trim() || x.html)) {
      pageGroups.push([]);
    }
    pageGroups[pageGroups.length - 1].push(b);
    if (b.endsWithPageBreak && pageGroups[pageGroups.length - 1].some(x => x.text.trim() || x.html)) {
      pageGroups.push([]);
    }
  }

  const nonEmptyGroups = pageGroups.filter(g => g.some(b => b.text.trim() || b.html));
  if (nonEmptyGroups.length > 1) {
    nonEmptyGroups.forEach((group, idx) => {
      const firstTextIdx = group.findIndex(b => b.text.trim());
      const firstTextBlock = firstTextIdx >= 0 ? group[firstTextIdx] : undefined;
      let chapterTitle = `Section ${idx + 1}`;
      let bodyBlocks = group;

      if (
        firstTextBlock &&
        firstTextBlock.text.length <= 80 &&
        (!firstTextBlock.text.endsWith('.') || matchesChapterHeading(firstTextBlock.text, true))
      ) {
        chapterTitle = firstTextBlock.text;
        // Remove the title block from body so it isn't duplicated between chapter title & body
        const remaining = group.filter((_, gIdx) => gIdx !== firstTextIdx);
        if (remaining.some(b => b.text.trim() || b.html)) {
          bodyBlocks = remaining;
        }
      }
      pushSection(chapterTitle, bodyBlocks);
    });
    return { detectedTitle, detectedAuthor, chapters: sections };
  }

  // Strategy D: Single-chapter fallback
  const fallbackBlocks = workingBlocks.filter(b => b.kind !== 'pageBreak');
  if (fallbackBlocks.some(b => b.text.trim().length > 0 || /<(?:img|hr|table)\b/i.test(b.html))) {
    pushSection(bookTitle, fallbackBlocks);
  } else {
    sections.push({
      title: bookTitle,
      html: `<h1>${escapeHtml(bookTitle)}</h1><p>Begin writing here...</p>`,
    });
  }

  return { detectedTitle, detectedAuthor, chapters: sections };
}

/**
 * Parses word/footnotes.xml or word/endnotes.xml into a map of noteId -> NoteDefinition.
 */
function parseNotesPart(
  notesXml: string | undefined,
  noteTagName: 'footnote' | 'endnote',
  baseCtx: Omit<ParseContext, 'footnotesById' | 'endnotesById' | 'pendingNotes' | 'noteCounter' | 'skippedImages'>
): Map<string, NoteDefinition> {
  const result = new Map<string, NoteDefinition>();
  if (!notesXml) return result;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(notesXml, 'application/xml');
    const root = doc.documentElement;
    if (!root || doc.querySelector('parsererror')) return result;

    const noteCtx: ParseContext = {
      ...baseCtx,
      footnotesById: new Map(),
      endnotesById: new Map(),
      pendingNotes: [],
      noteCounter: 0,
      skippedImages: 0,
    };

    for (const noteEl of childElements(root, noteTagName)) {
      const id = getAttr(noteEl, 'id');
      const noteType = getAttr(noteEl, 'type')?.toLowerCase();
      if (!id || noteType === 'separator' || noteType === 'continuationseparator') continue;
      const els = collectBodyElements(noteEl);
      const blocks = els.map(el =>
        el.localName === 'tbl' ? parseTable(el, noteCtx) : parseParagraph(el, noteCtx)
      );
      const html = blocksToHtml(blocks).trim();
      if (html) {
        result.set(id, { id, html });
      }
    }
  } catch {
    // Ignore malformed notes XML
  }
  return result;
}

/**
 * Parses a Word .docx binary file into a complete, editable EpubBook with chapter splitting,
 * title/metadata detection, embedded images, and EPUB 3 packaging metadata.
 */
export async function parseDocxToBook(
  data: ArrayBuffer | Uint8Array,
  fileName: string = 'manuscript.docx'
): Promise<EpubBook> {
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(data, { checkCRC32: true });
  } catch (err) {
    throw classifyZipLoadError(err);
  }

  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('Invalid DOCX file: word/document.xml was not found.');
  }

  let docXml: string;
  let stylesXml: string | undefined;
  let numberingXml: string | undefined;
  let relsXml: string | undefined;
  let coreXml: string | undefined;
  let footnotesXml: string | undefined;
  let endnotesXml: string | undefined;

  try {
    [docXml, stylesXml, numberingXml, relsXml, coreXml, footnotesXml, endnotesXml] = await Promise.all([
      docXmlFile.async('string'),
      zip.file('word/styles.xml')?.async('string'),
      zip.file('word/numbering.xml')?.async('string'),
      zip.file('word/_rels/document.xml.rels')?.async('string'),
      zip.file('docProps/core.xml')?.async('string'),
      zip.file('word/footnotes.xml')?.async('string'),
      zip.file('word/endnotes.xml')?.async('string'),
    ]);
  } catch (err) {
    throw classifyZipLoadError(err);
  }

  // Parse document.xml BEFORE creating any blob URLs so parse errors cannot leak URLs
  const parser = new DOMParser();
  const doc = parser.parseFromString(docXml, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid DOCX file: failed to parse word/document.xml.');
  }

  const bodyEl = firstChild(doc.documentElement, 'body');
  if (!bodyEl) {
    throw new Error('Invalid DOCX file: document body is missing.');
  }

  const coreMeta = parseCoreProperties(coreXml);
  const stylesMap = parseStylesMap(stylesXml);
  const numberingMap = parseNumberingMap(numberingXml);
  const rels = parseDocumentRels(relsXml);

  // Pre-compute referenced image relIds in document.xml / notes so orphan images are not extracted
  const referencedRelIds = new Set<string>();
  const collectRelRefs = (xmlRoot: Element) => {
    for (const blip of findDescendants(xmlRoot, 'blip')) {
      const id = getAttr(blip, 'embed') || getAttr(blip, 'link');
      if (id) referencedRelIds.add(id);
    }
    for (const imgData of findDescendants(xmlRoot, 'imagedata')) {
      const id = getAttr(imgData, 'id');
      if (id) referencedRelIds.add(id);
    }
  };
  collectRelRefs(bodyEl);

  // Extract only referenced embedded media assets (with failure-safe blobUrl cleanup)
  const rawFiles = new Map<string, Uint8Array>();
  const assets: EpubAsset[] = [];
  const manifest: Record<string, EpubManifestItem> = {};
  const imageHrefByRelId = new Map<string, string>();
  const hrefByMediaZipPath = new Map<string, string>();
  const createdBlobUrls: string[] = [];

  try {
    let imgCounter = 1;
    for (const [relId, mediaZipPath] of rels.images.entries()) {
      if (!referencedRelIds.has(relId)) continue;

      const existingHref = hrefByMediaZipPath.get(mediaZipPath);
      if (existingHref) {
        imageHrefByRelId.set(relId, existingHref);
        continue;
      }

      const mediaEntry = zip.file(mediaZipPath);
      if (!mediaEntry) continue;

      const bytes = await mediaEntry.async('uint8array');
      const rawFileName = mediaZipPath.split('/').pop() || `image_${imgCounter}.png`;
      const safeName = rawFileName.replace(/[^a-zA-Z0-9._-]/g, '_');
      const ext = safeName.split('.').pop()?.toLowerCase() || 'png';
      const mediaType = MIME_BY_EXT[ext] || 'image/png';
      const href = `Images/${imgCounter}_${safeName}`;
      const fullPath = `OEBPS/${href}`;
      const assetId = `img-${imgCounter}`;
      imgCounter++;

      hrefByMediaZipPath.set(mediaZipPath, href);
      imageHrefByRelId.set(relId, href);
      rawFiles.set(fullPath, bytes);

      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mediaType });
      const blobUrl = URL.createObjectURL(blob);
      createdBlobUrls.push(blobUrl);

      assets.push({
        id: assetId,
        href,
        fullPath,
        mediaType,
        size: bytes.length,
        blobUrl,
        data: bytes,
      });

      manifest[assetId] = {
        id: assetId,
        href,
        fullPath,
        mediaType,
      };
    }

    const baseCtx = {
      stylesMap,
      numberingMap,
      rels,
      imageHrefByRelId,
    };
    const footnotesById = parseNotesPart(footnotesXml, 'footnote', baseCtx);
    const endnotesById = parseNotesPart(endnotesXml, 'endnote', baseCtx);

    const ctx: ParseContext = {
      ...baseCtx,
      footnotesById,
      endnotesById,
      pendingNotes: [],
      noteCounter: 0,
      skippedImages: 0,
    };

    const bodyElements = collectBodyElements(bodyEl);
    const blocks: ParsedBlock[] = bodyElements.map(el => {
      if (el.localName === 'tbl') {
        return parseTable(el, ctx);
      }
      return parseParagraph(el, ctx);
    });

    if (ctx.pendingNotes.length > 0) {
      blocks.push({ kind: 'paragraph', text: '---', html: '<hr />' });
      blocks.push({ kind: 'paragraph', headingLevel: 2, text: 'Notes', html: '<h2>Notes</h2>' });
      for (const note of ctx.pendingNotes) {
        blocks.push({
          kind: 'paragraph',
          text: `[${note.marker}]`,
          html: `<div class="docx-note"><p><strong>[${note.marker}]</strong></p>${note.html}</div>`,
        });
      }
    }

    if (ctx.skippedImages > 0) {
      console.warn(
        `[DOCX Import] ${ctx.skippedImages} image reference(s) could not be imported (missing or external link).`
      );
    }

    // Derive fallback title from filename
    const baseFileName = fileName.replace(/\.docx$/i, '');
    const cleanBaseTitle = baseFileName
      .replace(/[-_]+/g, ' ')
      .replace(/\b\w/g, ch => ch.toUpperCase())
      .trim();

    const isGenericCoreTitle =
      !coreMeta.title ||
      /^(?:document|word\s*document|untitled|manuscript)$/i.test(coreMeta.title.trim()) ||
      coreMeta.title.trim().toLowerCase() === fileName.toLowerCase();

    const provisionalTitle =
      (!isGenericCoreTitle ? coreMeta.title?.trim() : '') || cleanBaseTitle || 'Untitled Manuscript';

    const { detectedTitle, detectedAuthor, chapters: chapterSections } = splitDocxBlocksIntoChapters(
      blocks,
      provisionalTitle
    );

    const isGenericFileTitle = /^(?:document|untitled|manuscript)\d*$/i.test(cleanBaseTitle);
    const title =
      detectedTitle ||
      (!isGenericCoreTitle ? coreMeta.title?.trim() : '') ||
      (!isGenericFileTitle && cleanBaseTitle ? cleanBaseTitle : '') ||
      (chapterSections[0]?.title || 'Untitled Manuscript');

    const creator =
      (coreMeta.creator && !/^(?:user|author|admin)$/i.test(coreMeta.creator) ? coreMeta.creator : '') ||
      detectedAuthor ||
      'Unknown Author';
    const language = coreMeta.language || 'en';
    const pubdate = coreMeta.pubdate || new Date().toISOString().split('T')[0];
    const identifier = normalizeBookIdentifier(coreMeta.identifier);

    // Default CSS & package metadata
    const cssContent = getDefaultMarkdownStyles();
    const encoder = new TextEncoder();
    const cssBytes = encoder.encode(cssContent);
    rawFiles.set('OEBPS/Styles/style.css', cssBytes);

    assets.unshift({
      id: 'style',
      href: 'Styles/style.css',
      fullPath: 'OEBPS/Styles/style.css',
      mediaType: 'text/css',
      size: cssBytes.length,
      data: cssBytes,
    });

    manifest.style = {
      id: 'style',
      href: 'Styles/style.css',
      fullPath: 'OEBPS/Styles/style.css',
      mediaType: 'text/css',
    };
    manifest.nav = {
      id: 'nav',
      href: 'nav.xhtml',
      fullPath: 'OEBPS/nav.xhtml',
      mediaType: 'application/xhtml+xml',
      properties: 'nav',
    };
    manifest.ncx = {
      id: 'ncx',
      href: 'toc.ncx',
      fullPath: 'OEBPS/toc.ncx',
      mediaType: 'application/x-dtbncx+xml',
    };

    const spine: EpubSpineItem[] = [];
    const chapters: EpubChapter[] = [];
    const toc: EpubTocItem[] = [];

    chapterSections.forEach((section, index) => {
      const chapterNum = index + 1;
      const chapterId = `chapter-${chapterNum}`;
      const href = `Text/chapter${chapterNum}.xhtml`;
      const fullPath = `OEBPS/Text/chapter${chapterNum}.xhtml`;
      const chapterTitle = section.title;
      const editableContent = injectAssetUrls(section.html, fullPath, assets);
      const originalXhtml = wrapInXhtml(section.html, chapterTitle, ['../Styles/style.css'], { lang: language });
      const wordCount = calculateWordCount(editableContent);

      manifest[chapterId] = {
        id: chapterId,
        href,
        fullPath,
        mediaType: 'application/xhtml+xml',
      };

      spine.push({ idref: chapterId });

      chapters.push({
        id: chapterId,
        href,
        fullPath,
        title: chapterTitle,
        content: editableContent,
        originalXhtml,
        order: index,
        wordCount,
      });

      toc.push({
        id: `toc-${chapterId}`,
        title: chapterTitle,
        href,
        chapterId,
        level: 1,
      });

      rawFiles.set(fullPath, encoder.encode(originalXhtml));
    });

    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;
    rawFiles.set('META-INF/container.xml', encoder.encode(containerXml));

    const navXml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${escapeXml(language)}" lang="${escapeXml(language)}">
<head><title>Table of Contents</title></head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Table of Contents</h1>
    <ol>
      ${chapters.map(c => `<li><a href="${escapeXml(c.href)}">${escapeXml(c.title)}</a></li>`).join('\n      ')}
    </ol>
  </nav>
</body>
</html>`;
    rawFiles.set('OEBPS/nav.xhtml', encoder.encode(navXml));

    const tocNcx = `<?xml version="1.0" encoding="UTF-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(identifier)}"/>
    <meta name="dtb:depth" content="1"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle><text>${escapeXml(title)}</text></docTitle>
  <navMap>
    ${chapters
      .map(
        (c, idx) => `
    <navPoint id="navpoint-${idx + 1}" playOrder="${idx + 1}">
      <navLabel><text>${escapeXml(c.title)}</text></navLabel>
      <content src="${escapeXml(c.href)}"/>
    </navPoint>`
      )
      .join('')}
  </navMap>
</ncx>`;
    rawFiles.set('OEBPS/toc.ncx', encoder.encode(tocNcx));

    const modifiedIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
    const publisherXml = coreMeta.publisher ? `\n    <dc:publisher>${escapeXml(coreMeta.publisher)}</dc:publisher>` : '';
    const rightsXml = coreMeta.rights ? `\n    <dc:rights>${escapeXml(coreMeta.rights)}</dc:rights>` : '';
    const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="pub-id" version="3.0" xml:lang="${escapeXml(language)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${escapeXml(identifier)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator id="creator">${escapeXml(creator)}</dc:creator>
    <dc:language>${escapeXml(language)}</dc:language>
    <dc:date>${escapeXml(pubdate)}</dc:date>${publisherXml}${rightsXml}
    <meta property="dcterms:modified">${modifiedIso}</meta>
  </metadata>
  <manifest>
    ${Object.values(manifest)
      .map(
        m =>
          `<item id="${escapeXml(m.id)}" href="${escapeXml(m.href)}" media-type="${escapeXml(m.mediaType)}"${
            m.properties ? ` properties="${escapeXml(m.properties)}"` : ''
          }/>`
      )
      .join('\n    ')}
  </manifest>
  <spine toc="ncx">
    ${spine.map(s => `<itemref idref="${escapeXml(s.idref)}"/>`).join('\n    ')}
  </spine>
</package>`;
    rawFiles.set('OEBPS/content.opf', encoder.encode(opfXml));

    return {
      version: '3.0',
      opfPath: 'OEBPS/content.opf',
      opfDir: 'OEBPS/',
      metadata: {
        title,
        creator,
        language,
        identifier,
        publisher: coreMeta.publisher || '',
        pubdate,
        rights: coreMeta.rights || '',
        description: coreMeta.description || '',
        subjects: coreMeta.subjects || [],
      },
      manifest,
      spine,
      chapters,
      folders: [],
      toc,
      tocPath: 'OEBPS/toc.ncx',
      navPath: 'OEBPS/nav.xhtml',
      assets,
      rawFiles,
      originalFileName: `${baseFileName || 'manuscript'}.chronicle`,
      writerData: {
        characters: [],
        locations: [],
        worldbuilding: [],
        timelines: [],
        comments: [],
        synopsis: coreMeta.description || '',
        dailyWordGoal: 0,
        customNotes: '',
      },
    };
  } catch (err) {
    // Revoke any blob URLs created during a failed parse
    for (const url of createdBlobUrls) {
      try {
        URL.revokeObjectURL(url);
      } catch {
        /* ignore */
      }
    }
    throw classifyZipLoadError(err);
  }
}
