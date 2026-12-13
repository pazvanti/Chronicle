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
};

const CHAPTER_HEADING_PATTERN =
  /^(?:(?:chapter|chapitre|capítulo|capitulo|capitolul|kapitel|part|book|act|section)\s+(?:\d+|[ivxlcdm]+|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)(?:[\s:.\-–—].*)?|prologue|epilogue|introduction|preface|foreword|afterword|acknowledg(?:e)?ments|dedication|appendix(?:\s+[a-z0-9]+)?)$/i;

const SCENE_BREAK_PATTERN = /^(?:\*{3,}|\*\s+\*\s+\*|-{3,}|_{3,}|~{3,}|#\s+#\s+#|•\s+•\s+•)$/;

/**
 * Checks whether a given file name or File object is a Word .docx document.
 */
export function isDocxFile(fileOrName: File | string): boolean {
  const name = typeof fileOrName === 'string' ? fileOrName : fileOrName.name;
  return name.toLowerCase().endsWith('.docx');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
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

    const getText = (localName: string): string => {
      const el = findDescendants(root, localName)[0];
      return el?.textContent?.trim() || '';
    };

    const title = getText('title');
    const creator = getText('creator');
    const description = getText('description');
    const subjectRaw = getText('subject');
    const createdRaw = getText('created');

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
    };
  } catch {
    return {};
  }
}

/**
 * Parses word/styles.xml to map styleId -> heading level / title / quote semantics (including inheritance).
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
): { headingLevel?: number; isTitle?: boolean; isSubtitle?: boolean; isQuote?: boolean } {
  if (!styleId) return {};

  const visited = new Set<string>();
  let currentId: string | undefined = styleId;
  let headingLevel: number | undefined;
  let isTitle = false;
  let isSubtitle = false;
  let isQuote = false;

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

  return { headingLevel, isTitle, isSubtitle, isQuote };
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

interface RelsInfo {
  hyperlinks: Map<string, string>;
  images: Map<string, string>;
}

/**
 * Parses word/_rels/document.xml.rels for external hyperlinks and embedded image paths.
 */
function parseDocumentRels(relsXml: string | undefined): RelsInfo {
  const hyperlinks = new Map<string, string>();
  const images = new Map<string, string>();
  if (!relsXml) return { hyperlinks, images };

  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(relsXml, 'application/xml');
    const root = doc.documentElement;
    if (!root || doc.querySelector('parsererror')) return { hyperlinks, images };

    for (const rel of childElements(root, 'Relationship')) {
      const id = getAttr(rel, 'Id');
      const type = getAttr(rel, 'Type') || '';
      const target = getAttr(rel, 'Target') || '';
      const mode = getAttr(rel, 'TargetMode') || '';
      if (!id || !target) continue;

      if (type.endsWith('/hyperlink') && mode.toLowerCase() === 'external') {
        hyperlinks.set(id, target);
      } else if (type.endsWith('/image')) {
        images.set(id, normalizeZipPath('word/', target));
      }
    }
  } catch {
    // Ignore malformed rels
  }

  return { hyperlinks, images };
}

/**
 * Converts a single w:r element to HTML and tracks whether it contains bold/page breaks.
 */
function parseRun(
  runEl: Element,
  rels: RelsInfo,
  mediaHrefByZipPath: Map<string, string>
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
      const blip = findDescendants(child, 'blip')[0];
      const imageData = findDescendants(child, 'imagedata')[0];
      const relId =
        (blip && (getAttr(blip, 'embed') || getAttr(blip, 'link'))) ||
        (imageData && getAttr(imageData, 'id'));
      if (relId) {
        const mediaZipPath = rels.images.get(relId);
        const assetHref = mediaZipPath ? mediaHrefByZipPath.get(mediaZipPath) : undefined;
        if (assetHref) {
          const docPr = findDescendants(child, 'docPr')[0];
          const alt = getAttr(docPr, 'descr') || getAttr(docPr, 'title') || '';
          rawHtml += `<img src="../${escapeHtml(assetHref)}" alt="${escapeHtml(alt)}" />`;
        }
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
 * Parses a w:p element into a structured block.
 */
function parseParagraph(
  pEl: Element,
  stylesMap: Map<string, StyleInfo>,
  numberingMap: Map<string, 'ul' | 'ol'>,
  rels: RelsInfo,
  mediaHrefByZipPath: Map<string, string>
): ParsedBlock {
  const pPr = firstChild(pEl, 'pPr');
  const styleId = getAttr(firstChild(pPr, 'pStyle'), 'val') || undefined;
  const semantics = resolveStyleSemantics(styleId, stylesMap);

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
      listType = numberingMap.get(`${numId}:${ilvl}`) || numberingMap.get(`${numId}:0`) || 'ul';
      listLevel = ilvl;
    }
  }

  let innerHtml = '';
  let plainText = '';
  let hasContentBeforePageBreak = false;
  let startsWithPageBreak = hasPageBreakBefore;
  let endsWithPageBreak = false;
  let allRunsBold = true;
  let sawTextRun = false;

  for (const child of childElements(pEl)) {
    const tag = child.localName;
    if (tag === 'r') {
      const run = parseRun(child, rels, mediaHrefByZipPath);
      if (run.hasPageBreak) {
        if (!hasContentBeforePageBreak && !plainText.trim() && !innerHtml) {
          startsWithPageBreak = true;
        } else {
          endsWithPageBreak = true;
        }
      }
      if (run.text.trim()) {
        sawTextRun = true;
        hasContentBeforePageBreak = true;
        if (!run.isBold) allRunsBold = false;
      }
      innerHtml += run.html;
      plainText += run.text;
    } else if (tag === 'hyperlink') {
      const rId = getAttr(child, 'id');
      const targetUrl = rId ? rels.hyperlinks.get(rId) : undefined;
      let linkHtml = '';
      let linkText = '';
      for (const linkRunEl of childElements(child, 'r')) {
        const run = parseRun(linkRunEl, rels, mediaHrefByZipPath);
        linkHtml += run.html;
        linkText += run.text;
        if (run.text.trim()) {
          sawTextRun = true;
          hasContentBeforePageBreak = true;
          if (!run.isBold) allRunsBold = false;
        }
      }
      plainText += linkText;
      if (targetUrl && linkHtml) {
        innerHtml += `<a href="${escapeHtml(targetUrl)}">${linkHtml}</a>`;
      } else {
        innerHtml += linkHtml;
      }
    }
  }

  const trimmedText = plainText.replace(/\s+/g, ' ').trim();

  // Standalone page break paragraph with no text/images
  if (!trimmedText && !innerHtml && (startsWithPageBreak || endsWithPageBreak)) {
    return { kind: 'pageBreak', startsWithPageBreak: true, text: '', html: '' };
  }

  // Horizontal rule / scene break
  if (
    (!trimmedText && !innerHtml && hasBottomBorder) ||
    SCENE_BREAK_PATTERN.test(trimmedText)
  ) {
    return {
      kind: 'paragraph',
      startsWithPageBreak,
      endsWithPageBreak,
      text: trimmedText,
      html: '<hr />',
    };
  }

  const alignStyle =
    jcVal === 'center' || jcVal === 'right' || jcVal === 'both'
      ? ` style="text-align: ${jcVal === 'both' ? 'justify' : jcVal};"`
      : '';

  let html = '';
  if (innerHtml) {
    if (headingLevel !== undefined) {
      html = `<h${headingLevel}${alignStyle}>${innerHtml}</h${headingLevel}>`;
    } else if (listType) {
      html = `<li>${innerHtml}</li>`;
    } else if (semantics.isQuote) {
      html = `<blockquote><p${alignStyle}>${innerHtml}</p></blockquote>`;
    } else {
      html = `<p${alignStyle}>${innerHtml}</p>`;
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
    isBoldOnly: sawTextRun && allRunsBold,
    isCentered,
    isAllCaps,
    hasBottomBorder,
    startsWithPageBreak,
    endsWithPageBreak,
    listType,
    listLevel,
    text: trimmedText,
    html,
  };
}

/**
 * Converts a w:tbl element into a semantic HTML table.
 */
function parseTable(
  tblEl: Element,
  stylesMap: Map<string, StyleInfo>,
  numberingMap: Map<string, 'ul' | 'ol'>,
  rels: RelsInfo,
  mediaHrefByZipPath: Map<string, string>
): ParsedBlock {
  const rows = childElements(tblEl, 'tr');
  if (rows.length === 0) {
    return { kind: 'table', text: '', html: '' };
  }

  const headerRowsHtml: string[] = [];
  const bodyRowsHtml: string[] = [];
  const plainParts: string[] = [];

  rows.forEach((trEl, rowIndex) => {
    const trPr = firstChild(trEl, 'trPr');
    const isHeaderRow = Boolean(firstChild(trPr, 'tblHeader')) || (rowIndex === 0 && rows.length > 1);
    const cellTag = isHeaderRow ? 'th' : 'td';
    const cells = childElements(trEl, 'tc');

    const cellsHtml = cells
      .map(tcEl => {
        const cellParagraphs = childElements(tcEl, 'p')
          .map(p => parseParagraph(p, stylesMap, numberingMap, rels, mediaHrefByZipPath))
          .filter(b => b.html || b.text);
        const cellText = cellParagraphs.map(b => b.text).filter(Boolean).join(' ');
        if (cellText) plainParts.push(cellText);
        const cellBody = cellParagraphs.map(b => b.html).join('');
        return `  <${cellTag}>${cellBody || '&#160;'}</${cellTag}>`;
      })
      .join('\n');

    const rowHtml = `<tr>\n${cellsHtml}\n</tr>`;
    if (isHeaderRow && bodyRowsHtml.length === 0) {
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
 * Unwraps w:body children (including w:sdt structured document tags) in document order.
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
 * Serializes a sequence of ParsedBlocks into clean HTML, grouping consecutive list items into <ul> / <ol>.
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
      const listTag = block.listType;
      const items: string[] = [];
      while (i < blocks.length && blocks[i].listType === listTag) {
        if (blocks[i].html) items.push(blocks[i].html);
        i++;
      }
      if (items.length > 0) {
        out.push(`<${listTag}>\n${items.join('\n')}\n</${listTag}>`);
      }
      continue;
    }

    out.push(block.html);
    i++;
  }

  return out.join('\n');
}

function isLikelyStandaloneHeading(block: ParsedBlock, precededByBreak: boolean): boolean {
  if (block.kind !== 'paragraph') return false;
  const text = block.text;
  if (!text || text.length > 90) return false;
  if (SCENE_BREAK_PATTERN.test(text)) return false;

  if (CHAPTER_HEADING_PATTERN.test(text)) return true;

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
    if (blocks.slice(idx).some(b => b.text || b.html)) {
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
      const beforeFirstH1 = workingBlocks.slice(0, firstH1Idx).some(b => b.text || b.html);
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
        if (currentTitle !== null || currentBlocks.some(b => b.text || b.html)) {
          pushSection(
            currentTitle || (sections.length === 0 ? 'Introduction' : `Chapter ${sections.length + 1}`),
            currentBlocks
          );
        }
        currentTitle = block.text;
        const promotedHtml = block.html.replace(
          new RegExp(`^<h${splitHeadingLevel}(\\b[^>]*)>([\\s\\S]*)</h${splitHeadingLevel}>$`),
          '<h1$1>$2</h1>'
        );
        currentBlocks = [{ ...block, headingLevel: 1, html: promotedHtml }];
      } else {
        currentBlocks.push(block);
      }
    }

    if (currentTitle !== null || currentBlocks.some(b => b.text || b.html)) {
      pushSection(
        currentTitle || (sections.length === 0 ? bookTitle : `Chapter ${sections.length + 1}`),
        currentBlocks
      );
    }

    return { detectedTitle, detectedAuthor, chapters: sections };
  }

  // Strategy B: Heuristic chapter headings (e.g. "Chapter 1", "Prologue", bold/centered after page break)
  const heuristicSplitIndices: number[] = [];
  let prevEndedWithBreak = true;
  for (let i = 0; i < workingBlocks.length; i++) {
    const b = workingBlocks[i];
    if (b.kind === 'pageBreak') {
      prevEndedWithBreak = true;
      continue;
    }
    const precededByBreak = prevEndedWithBreak || Boolean(b.startsWithPageBreak);
    if (isLikelyStandaloneHeading(b, precededByBreak)) {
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
        if (currentTitle !== null || currentBlocks.some(x => x.text || x.html)) {
          pushSection(
            currentTitle || (sections.length === 0 ? 'Introduction' : `Chapter ${sections.length + 1}`),
            currentBlocks
          );
        }
        currentTitle = b.text;
        currentBlocks = [{ ...b, headingLevel: 1, html: `<h1>${escapeHtml(b.text)}</h1>` }];
      } else {
        currentBlocks.push(b);
      }
    }

    if (currentTitle !== null || currentBlocks.some(x => x.text || x.html)) {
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
      if (pageGroups[pageGroups.length - 1].some(x => x.text || x.html)) {
        pageGroups.push([]);
      }
      continue;
    }
    if (b.startsWithPageBreak && pageGroups[pageGroups.length - 1].some(x => x.text || x.html)) {
      pageGroups.push([]);
    }
    pageGroups[pageGroups.length - 1].push(b);
    if (b.endsWithPageBreak && pageGroups[pageGroups.length - 1].some(x => x.text || x.html)) {
      pageGroups.push([]);
    }
  }

  const nonEmptyGroups = pageGroups.filter(g => g.some(b => b.text || b.html));
  if (nonEmptyGroups.length > 1) {
    nonEmptyGroups.forEach((group, idx) => {
      const firstTextBlock = group.find(b => b.text);
      let chapterTitle = `Chapter ${idx + 1}`;
      if (
        firstTextBlock &&
        firstTextBlock.text.length <= 80 &&
        (!firstTextBlock.text.endsWith('.') || CHAPTER_HEADING_PATTERN.test(firstTextBlock.text))
      ) {
        chapterTitle = firstTextBlock.text;
      }
      pushSection(chapterTitle, group);
    });
    return { detectedTitle, detectedAuthor, chapters: sections };
  }

  // Strategy D: Single-chapter fallback
  const fallbackBlocks = workingBlocks.filter(b => b.kind !== 'pageBreak');
  if (fallbackBlocks.some(b => b.text || b.html)) {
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
 * Parses a Word .docx binary file into a complete, editable EpubBook with chapter splitting,
 * title/metadata detection, embedded images, and EPUB 3 packaging metadata.
 */
export async function parseDocxToBook(
  data: ArrayBuffer | Uint8Array,
  fileName: string = 'manuscript.docx'
): Promise<EpubBook> {
  const zip = await JSZip.loadAsync(data);

  const docXmlFile = zip.file('word/document.xml');
  if (!docXmlFile) {
    throw new Error('Invalid DOCX file: word/document.xml was not found.');
  }

  const [docXml, stylesXml, numberingXml, relsXml, coreXml] = await Promise.all([
    docXmlFile.async('string'),
    zip.file('word/styles.xml')?.async('string'),
    zip.file('word/numbering.xml')?.async('string'),
    zip.file('word/_rels/document.xml.rels')?.async('string'),
    zip.file('docProps/core.xml')?.async('string'),
  ]);

  const coreMeta = parseCoreProperties(coreXml);
  const stylesMap = parseStylesMap(stylesXml);
  const numberingMap = parseNumberingMap(numberingXml);
  const rels = parseDocumentRels(relsXml);

  // Extract embedded media assets referenced in document.xml.rels
  const rawFiles = new Map<string, Uint8Array>();
  const assets: EpubAsset[] = [];
  const manifest: Record<string, EpubManifestItem> = {};
  const mediaHrefByZipPath = new Map<string, string>();
  const seenMediaPaths = new Set<string>();

  let imgCounter = 1;
  for (const mediaZipPath of rels.images.values()) {
    if (seenMediaPaths.has(mediaZipPath)) continue;
    seenMediaPaths.add(mediaZipPath);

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

    mediaHrefByZipPath.set(mediaZipPath, href);
    rawFiles.set(fullPath, bytes);

    const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mediaType });
    const blobUrl = URL.createObjectURL(blob);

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

  // Parse document.xml body into structured blocks
  const parser = new DOMParser();
  const doc = parser.parseFromString(docXml, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Invalid DOCX file: failed to parse word/document.xml.');
  }

  const bodyEl = firstChild(doc.documentElement, 'body');
  if (!bodyEl) {
    throw new Error('Invalid DOCX file: document body is missing.');
  }

  const bodyElements = collectBodyElements(bodyEl);
  const blocks: ParsedBlock[] = bodyElements.map(el => {
    if (el.localName === 'tbl') {
      return parseTable(el, stylesMap, numberingMap, rels, mediaHrefByZipPath);
    }
    return parseParagraph(el, stylesMap, numberingMap, rels, mediaHrefByZipPath);
  });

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
  const language = 'en';
  const pubdate = coreMeta.pubdate || new Date().toISOString().split('T')[0];
  const identifier = normalizeBookIdentifier();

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
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${language}" lang="${language}">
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
  const opfXml = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" unique-identifier="pub-id" version="3.0" xml:lang="${escapeXml(language)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${escapeXml(identifier)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator id="creator">${escapeXml(creator)}</dc:creator>
    <dc:language>${escapeXml(language)}</dc:language>
    <dc:date>${escapeXml(pubdate)}</dc:date>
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
      publisher: '',
      pubdate,
      rights: '',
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
}
