import { resolvePath, getRelativePath } from './pathUtils';
import { EpubAsset } from '../../types/project';

/**
 * Calculates word count from HTML or plain text string.
 * Optimized for performance: strips HTML tags and entities via fast regex to avoid
 * costly DOM element creation, DOM parsing, and large array allocations.
 */
export function calculateWordCount(htmlOrText: string): number {
  if (!htmlOrText) return 0;
  let text = htmlOrText;
  if (text.includes('<')) {
    text = text
      .replace(/<!--[\s\S]*?-->/g, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ');
  }
  if (text.includes('&')) {
    text = text.replace(/&[a-zA-Z0-9#]+;/g, ' ');
  }
  const match = text.match(/\S+/g);
  return match ? match.length : 0;
}

/**
 * Extracts a sensible title from XHTML/HTML content (e.g. <title>, <h1>, <h2>, or first sentence)
 */
export function extractChapterTitle(html: string, fallback: string = 'Untitled Chapter'): string {
  if (!html) return fallback;
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    
    // Check <title>
    const titleTag = doc.querySelector('title');
    if (titleTag && titleTag.textContent?.trim()) {
      return titleTag.textContent.trim();
    }
    
    // Check headings <h1>, <h2>, <h3>
    const heading = doc.querySelector('h1, h2, h3, h4');
    if (heading && heading.textContent?.trim()) {
      return heading.textContent.trim();
    }
    
    // Check first paragraph
    const p = doc.querySelector('p');
    if (p && p.textContent?.trim()) {
      const pText = p.textContent.trim();
      return pText.length > 40 ? pText.substring(0, 37) + '...' : pText;
    }
  } catch {
    // ignore
  }
  return fallback;
}

/**
 * Extracts all headings from a chapter to assist with chapter splitting or TOC generation
 */
export function extractHeadings(html: string): Array<{ tag: string; text: string; id?: string; index: number }> {
  if (!html) return [];
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, 'text/html');
    const headings = Array.from(doc.querySelectorAll('h1, h2, h3, h4, h5, h6'));
    return headings.map((h, i) => ({
      tag: h.tagName.toLowerCase(),
      text: h.textContent?.trim() || `Heading ${i + 1}`,
      id: h.id || undefined,
      index: i,
    }));
  } catch {
    return [];
  }
}

/**
 * Filters and sanitizes CSS declarations inside an inline style attribute,
 * respecting quoted strings and parentheses (e.g. url(...), rgb(...)).
 * Drops malformed declarations (such as missing ':' or empty values) that cause CSS-008.
 */
export function filterInlineStyle(
  style: string,
  keepPredicate?: (prop: string, value: string) => boolean
): string {
  if (!style) return '';

  const declarations: string[] = [];
  let current = '';
  let quote: string | null = null;
  let parenDepth = 0;

  for (let i = 0; i < style.length; i++) {
    const ch = style[i];
    if (quote) {
      current += ch;
      if (ch === '\\' && i + 1 < style.length) {
        current += style[++i];
      } else if (ch === quote) {
        quote = null;
      }
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      current += ch;
    } else if (ch === '(') {
      parenDepth++;
      current += ch;
    } else if (ch === ')') {
      if (parenDepth > 0) parenDepth--;
      current += ch;
    } else if (ch === ';' && parenDepth === 0) {
      if (current.trim()) declarations.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  if (!quote && parenDepth === 0 && current.trim()) {
    declarations.push(current.trim());
  }

  const valid: string[] = [];
  for (const decl of declarations) {
    let colonIdx = -1;
    let q: string | null = null;
    let pd = 0;
    for (let i = 0; i < decl.length; i++) {
      const ch = decl[i];
      if (q) {
        if (ch === '\\' && i + 1 < decl.length) i++;
        else if (ch === q) q = null;
      } else if (ch === '"' || ch === "'") {
        q = ch;
      } else if (ch === '(') {
        pd++;
      } else if (ch === ')' && pd > 0) {
        pd--;
      } else if (ch === ':' && pd === 0) {
        colonIdx = i;
        break;
      }
    }
    if (colonIdx <= 0) continue;

    const prop = decl.slice(0, colonIdx).trim();
    const val = decl.slice(colonIdx + 1).trim();
    if (!/^(?:--[a-zA-Z0-9_-]+|-?[a-zA-Z][a-zA-Z0-9-]*)$/.test(prop) || !val) {
      continue;
    }
    if (keepPredicate && !keepPredicate(prop.toLowerCase(), val)) {
      continue;
    }
    valid.push(`${prop}: ${val}`);
  }

  return valid.join('; ');
}

/**
 * Injects asset blob URLs into HTML content for live rendering in the editor & reader
 */
export function injectAssetUrls(
  htmlContent: string,
  chapterFullPath: string,
  assets: EpubAsset[]
): string {
  if (!htmlContent) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(htmlContent, 'text/html');
    
    // Build map of fullPath -> blobUrl and original href -> blobUrl
    const assetMap = new Map<string, string>();
    for (const asset of assets) {
      if (asset.blobUrl) {
        assetMap.set(asset.fullPath, asset.blobUrl);
      }
    }

    // Replace <img> src
    const images = doc.querySelectorAll('img, image');
    images.forEach(img => {
      const src = img.getAttribute('src') || img.getAttribute('xlink:href') || img.getAttribute('href');
      if (src && !src.startsWith('data:') && !src.startsWith('http://') && !src.startsWith('https://') && !src.startsWith('blob:')) {
        const resolved = resolvePath(chapterFullPath, src);
        const blobUrl = assetMap.get(resolved);
        if (blobUrl) {
          img.setAttribute('src', blobUrl);
          img.setAttribute('data-original-src', src);
        }
      }
    });

    // Normalize hardcoded black/dark colors on elements so they don't cause black-on-dark unreadability
    const darkColors = new Set(['#000000', '#000', '#111111', '#111', '#222222', '#222', 'black']);
    const whiteColors = new Set(['#ffffff', '#fff', 'white']);
    const coloredElements = doc.querySelectorAll('[style], font[color]');
    coloredElements.forEach(el => {
      // Clean <font color="...">
      if (el.tagName.toLowerCase() === 'font') {
        const fontColor = el.getAttribute('color')?.trim().toLowerCase();
        if (fontColor && darkColors.has(fontColor)) {
          el.removeAttribute('color');
        }
      }
      // Clean style="... color: black / #000 ..." without corrupting properties like border-color
      const style = el.getAttribute('style');
      if (style) {
        const cleanedStyle = filterInlineStyle(style, (prop, val) => {
          const normVal = val.replace(/\s+/g, '').toLowerCase();
          if (prop === 'color' && (darkColors.has(normVal) || normVal === 'rgb(0,0,0)' || normVal === 'rgba(0,0,0,1)')) {
            return false;
          }
          if (prop === 'background-color' && (whiteColors.has(normVal) || normVal === 'rgb(255,255,255)')) {
            return false;
          }
          return true;
        });
        if (cleanedStyle) {
          el.setAttribute('style', cleanedStyle);
        } else {
          el.removeAttribute('style');
        }
      }
    });

    // Extract body content or full HTML if needed
    return doc.body.innerHTML;
  } catch (err) {
    console.error('Failed to inject asset URLs:', err);
    return htmlContent;
  }
}

/**
 * Restores original relative paths from blob URLs or data-original-src attributes
 */
export function restoreAssetUrls(
  bodyHtml: string,
  chapterFullPath: string,
  assets: EpubAsset[]
): string {
  if (!bodyHtml) return '';
  try {
    const parser = new DOMParser();
    const doc = parser.parseFromString(bodyHtml, 'text/html');
    
    const blobToAsset = new Map<string, EpubAsset>();
    for (const asset of assets) {
      if (asset.blobUrl) {
        blobToAsset.set(asset.blobUrl, asset);
      }
    }

    const images = doc.querySelectorAll('img, image');
    images.forEach(img => {
      const orig = img.getAttribute('data-original-src');
      if (orig) {
        img.setAttribute('src', orig);
        img.removeAttribute('data-original-src');
      } else {
        const src = img.getAttribute('src');
        if (src && blobToAsset.has(src)) {
          const asset = blobToAsset.get(src)!;
          const relative = getRelativePath(chapterFullPath, asset.fullPath);
          img.setAttribute('src', relative);
        }
      }
    });

    return doc.body.innerHTML;
  } catch (err) {
    console.error('Failed to restore asset URLs:', err);
    return bodyHtml;
  }
}

/**
 * Named HTML entities to decimal XML character references map.
 * Strict XML parsers only recognize &amp;, &lt;, &gt;, &quot;, and &apos;.
 * Any other named HTML entities (such as &nbsp;, &mdash;, &copy;) must be converted
 * to numerical character references (e.g. &#160;) to be valid in standalone XHTML.
 */
export const HTML_ENTITY_MAP: Record<string, string> = {
  nbsp: '&#160;',
  iexcl: '&#161;',
  cent: '&#162;',
  pound: '&#163;',
  curren: '&#164;',
  yen: '&#165;',
  brvbar: '&#166;',
  sect: '&#167;',
  uml: '&#168;',
  copy: '&#169;',
  ordf: '&#170;',
  laquo: '&#171;',
  not: '&#172;',
  shy: '&#173;',
  reg: '&#174;',
  macr: '&#175;',
  deg: '&#176;',
  plusmn: '&#177;',
  sup2: '&#178;',
  sup3: '&#179;',
  acute: '&#180;',
  micro: '&#181;',
  para: '&#182;',
  middot: '&#183;',
  cedil: '&#184;',
  sup1: '&#185;',
  ordm: '&#186;',
  raquo: '&#187;',
  frac14: '&#188;',
  frac12: '&#189;',
  frac34: '&#190;',
  iquest: '&#191;',
  Agrave: '&#192;',
  Aacute: '&#193;',
  Acirc: '&#194;',
  Atilde: '&#195;',
  Auml: '&#196;',
  Aring: '&#197;',
  AElig: '&#198;',
  Ccedil: '&#199;',
  Egrave: '&#200;',
  Eacute: '&#201;',
  Ecirc: '&#202;',
  Euml: '&#203;',
  Igrave: '&#204;',
  Iacute: '&#205;',
  Icirc: '&#206;',
  Iuml: '&#207;',
  ETH: '&#208;',
  Ntilde: '&#209;',
  Ograve: '&#210;',
  Oacute: '&#211;',
  Ocirc: '&#212;',
  Otilde: '&#213;',
  Ouml: '&#214;',
  times: '&#215;',
  Oslash: '&#216;',
  Ugrave: '&#217;',
  Uacute: '&#218;',
  Ucirc: '&#219;',
  Uuml: '&#220;',
  Yacute: '&#221;',
  THORN: '&#222;',
  szlig: '&#223;',
  agrave: '&#224;',
  aacute: '&#225;',
  acirc: '&#226;',
  atilde: '&#227;',
  auml: '&#228;',
  aring: '&#229;',
  aelig: '&#230;',
  ccedil: '&#231;',
  egrave: '&#232;',
  eacute: '&#233;',
  ecirc: '&#234;',
  euml: '&#235;',
  igrave: '&#236;',
  iacute: '&#237;',
  icirc: '&#238;',
  iuml: '&#239;',
  eth: '&#240;',
  ntilde: '&#241;',
  ograve: '&#242;',
  oacute: '&#243;',
  ocirc: '&#244;',
  otilde: '&#245;',
  ouml: '&#246;',
  divide: '&#247;',
  oslash: '&#248;',
  ugrave: '&#249;',
  uacute: '&#250;',
  ucirc: '&#251;',
  uuml: '&#252;',
  yacute: '&#253;',
  thorn: '&#254;',
  yuml: '&#255;',
  OElig: '&#338;',
  oelig: '&#339;',
  Scaron: '&#352;',
  scaron: '&#353;',
  Yuml: '&#376;',
  fnof: '&#402;',
  circ: '&#710;',
  tilde: '&#732;',
  Alpha: '&#913;',
  Beta: '&#914;',
  Gamma: '&#915;',
  Delta: '&#916;',
  Epsilon: '&#917;',
  Zeta: '&#918;',
  Eta: '&#919;',
  Theta: '&#920;',
  Iota: '&#921;',
  Kappa: '&#922;',
  Lambda: '&#923;',
  Mu: '&#924;',
  Nu: '&#925;',
  Xi: '&#926;',
  Omicron: '&#927;',
  Pi: '&#928;',
  Rho: '&#929;',
  Sigma: '&#931;',
  Tau: '&#932;',
  Upsilon: '&#933;',
  Phi: '&#934;',
  Chi: '&#935;',
  Psi: '&#936;',
  Omega: '&#937;',
  alpha: '&#945;',
  beta: '&#946;',
  gamma: '&#947;',
  delta: '&#948;',
  epsilon: '&#949;',
  zeta: '&#950;',
  eta: '&#951;',
  theta: '&#952;',
  iota: '&#953;',
  kappa: '&#954;',
  lambda: '&#955;',
  mu: '&#956;',
  nu: '&#957;',
  xi: '&#958;',
  omicron: '&#959;',
  pi: '&#960;',
  rho: '&#961;',
  sigmaf: '&#962;',
  sigma: '&#963;',
  tau: '&#964;',
  upsilon: '&#965;',
  phi: '&#966;',
  chi: '&#967;',
  psi: '&#968;',
  omega: '&#969;',
  thetasym: '&#977;',
  upsih: '&#978;',
  piv: '&#982;',
  ensp: '&#8194;',
  emsp: '&#8195;',
  thinsp: '&#8201;',
  zwnj: '&#8204;',
  zwj: '&#8205;',
  lrm: '&#8206;',
  rlm: '&#8207;',
  ndash: '&#8211;',
  mdash: '&#8212;',
  lsquo: '&#8216;',
  rsquo: '&#8217;',
  sbquo: '&#8218;',
  ldquo: '&#8220;',
  rdquo: '&#8221;',
  bdquo: '&#8222;',
  dagger: '&#8224;',
  Dagger: '&#8225;',
  bull: '&#8226;',
  hellip: '&#8230;',
  permil: '&#8240;',
  prime: '&#8242;',
  Prime: '&#8243;',
  lsaquo: '&#8249;',
  rsaquo: '&#8250;',
  oline: '&#8254;',
  frasl: '&#8260;',
  euro: '&#8364;',
  trade: '&#8482;',
  larr: '&#8592;',
  uarr: '&#8593;',
  rarr: '&#8594;',
  darr: '&#8595;',
  harr: '&#8596;',
  crarr: '&#8629;',
  lceil: '&#8968;',
  rceil: '&#8969;',
  lfloor: '&#8970;',
  rfloor: '&#8971;',
  loz: '&#9674;',
  spades: '&#9824;',
  clubs: '&#9827;',
  hearts: '&#9829;',
  diams: '&#9830;',
};

let entityDecoderEl: HTMLTextAreaElement | null = null;

/**
 * Replaces non-XML named entities with decimal numeric character references.
 */
export function sanitizeXmlEntities(html: string): string {
  if (!html) return '';
  return html.replace(/&([a-zA-Z0-9]+);/g, (match, entity) => {
    const lower = entity.toLowerCase();
    if (['amp', 'lt', 'gt', 'quot', 'apos'].includes(lower)) {
      return `&${lower};`;
    }
    if (HTML_ENTITY_MAP[entity]) {
      return HTML_ENTITY_MAP[entity];
    }
    if (lower === 'nbsp') {
      return '&#160;';
    }
    if (typeof document !== 'undefined') {
      if (!entityDecoderEl) {
        entityDecoderEl = document.createElement('textarea');
      }
      entityDecoderEl.innerHTML = match;
      const decoded = entityDecoderEl.value;
      if (decoded && decoded !== match) {
        return Array.from(decoded)
          .map(ch => `&#${ch.codePointAt(0)};`)
          .join('');
      }
    }
    return match;
  });
}

/**
 * Ensures all HTML void elements are self-closing (<img ... />, <br />, <hr />, etc.)
 */
export function selfCloseVoidElements(html: string): string {
  if (!html) return '';
  return html.replace(
    /<(img|br|hr|input|col|area|base|embed|source|track|wbr|link|meta)(\b[^>]*?)(?<!\/)>/gi,
    '<$1$2 />'
  );
}

export interface WrapInXhtmlOptions {
  lang?: string;
  headStyle?: string;
}

const HTML_FONT_SIZE_MAP: Record<string, string> = {
  '1': 'x-small',
  '2': 'small',
  '3': 'medium',
  '4': 'large',
  '5': 'x-large',
  '6': 'xx-large',
  '7': 'xxx-large',
};

function appendInlineStyle(el: Element, declaration: string): void {
  const existing = el.getAttribute('style')?.trim() || '';
  el.setAttribute('style', existing ? `${existing}; ${declaration}` : declaration);
}

function replaceTagKeepingChildren(doc: Document, el: Element, newTag: string): Element {
  const replacement = doc.createElement(newTag);
  for (const attr of Array.from(el.attributes)) {
    replacement.setAttribute(attr.name, attr.value);
  }
  while (el.firstChild) {
    replacement.appendChild(el.firstChild);
  }
  el.parentNode?.replaceChild(replacement, el);
  return replacement;
}

function unwrapElement(el: Element): void {
  const parent = el.parentNode;
  if (!parent) return;
  while (el.firstChild) {
    parent.insertBefore(el.firstChild, el);
  }
  parent.removeChild(el);
}

/**
 * Normalizes HTML DOM inside an EPUB Content Document for strict W3C EPUB 3 / XHTML5 compliance:
 * - Moves any <body> <style> elements into <head>
 * - Converts obsolete HTML4 elements (<font>, <center>, <strike>, <big>, <tt>, etc.)
 * - Converts/strips obsolete HTML4 attributes (align, valign, bgcolor, a[name], table border/cellpadding, etc.)
 * - Ensures every <img> has an alt attribute
 * - Normalizes invalid data-* attributes and sanitizes all inline style="..." CSS declarations
 */
export function normalizeHtmlForEpub3(doc: Document): void {
  if (!doc || !doc.body) return;

  // 1. Move <style> elements out of <body> into <head> (style in body is invalid RSC-005 in EPUB 3)
  const bodyStyles = Array.from(doc.body.querySelectorAll('style'));
  for (const styleEl of bodyStyles) {
    const cssText = styleEl.textContent?.trim();
    if (cssText && doc.head) {
      styleEl.setAttribute('type', 'text/css');
      doc.head.appendChild(styleEl);
    } else {
      styleEl.parentNode?.removeChild(styleEl);
    }
  }

  // 2. Convert obsolete HTML4 elements (process deepest nodes first)
  const obsoleteEls = Array.from(
    doc.body.querySelectorAll('font, center, strike, big, tt, basefont, blink, marquee')
  ).reverse();
  for (const el of obsoleteEls) {
    const tag = el.tagName.toLowerCase();
    if (tag === 'font') {
      const color = el.getAttribute('color')?.trim();
      const face = el.getAttribute('face')?.trim();
      const size = el.getAttribute('size')?.trim();
      el.removeAttribute('color');
      el.removeAttribute('face');
      el.removeAttribute('size');
      if (color) appendInlineStyle(el, `color: ${color}`);
      if (face) appendInlineStyle(el, `font-family: ${face}`);
      if (size && HTML_FONT_SIZE_MAP[size]) {
        appendInlineStyle(el, `font-size: ${HTML_FONT_SIZE_MAP[size]}`);
      }
      if (el.attributes.length > 0) {
        replaceTagKeepingChildren(doc, el, 'span');
      } else {
        unwrapElement(el);
      }
    } else if (tag === 'center') {
      appendInlineStyle(el, 'text-align: center');
      replaceTagKeepingChildren(doc, el, 'div');
    } else if (tag === 'strike') {
      replaceTagKeepingChildren(doc, el, 's');
    } else if (tag === 'big') {
      appendInlineStyle(el, 'font-size: larger');
      replaceTagKeepingChildren(doc, el, 'span');
    } else if (tag === 'tt') {
      replaceTagKeepingChildren(doc, el, 'code');
    } else {
      unwrapElement(el);
    }
  }

  // 3. Clean attributes on all elements in body
  const alignableTags = new Set([
    'p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'td', 'th', 'tr', 'caption', 'col', 'colgroup', 'thead', 'tbody', 'tfoot',
  ]);
  const validAligns = new Set(['left', 'center', 'right', 'justify']);
  const validValigns = new Set(['top', 'middle', 'bottom', 'baseline']);

  const allElements = Array.from(doc.body.querySelectorAll('*'));
  for (const el of allElements) {
    const tag = el.tagName.toLowerCase();

    // Remove transient editor attributes
    el.removeAttribute('contenteditable');
    el.removeAttribute('data-gramm');
    el.removeAttribute('spellcheck');
    el.removeAttribute('data-original-src');

    // <a name="..."> -> id="..."
    if (tag === 'a' && el.hasAttribute('name')) {
      const anchorName = el.getAttribute('name')?.trim();
      if (anchorName && !el.hasAttribute('id') && !doc.getElementById(anchorName)) {
        el.setAttribute('id', anchorName);
      }
      el.removeAttribute('name');
    }

    // align="..."
    if (el.hasAttribute('align')) {
      const alignVal = el.getAttribute('align')?.trim().toLowerCase() || '';
      if (alignableTags.has(tag) && validAligns.has(alignVal)) {
        appendInlineStyle(el, `text-align: ${alignVal}`);
      }
      el.removeAttribute('align');
    }

    // valign="..."
    if (el.hasAttribute('valign')) {
      const valignVal = el.getAttribute('valign')?.trim().toLowerCase() || '';
      if (validValigns.has(valignVal)) {
        appendInlineStyle(el, `vertical-align: ${valignVal}`);
      }
      el.removeAttribute('valign');
    }

    // bgcolor="..."
    if (el.hasAttribute('bgcolor')) {
      const bg = el.getAttribute('bgcolor')?.trim();
      if (bg) appendInlineStyle(el, `background-color: ${bg}`);
      el.removeAttribute('bgcolor');
    }

    // nowrap on td/th
    if ((tag === 'td' || tag === 'th') && el.hasAttribute('nowrap')) {
      appendInlineStyle(el, 'white-space: nowrap');
      el.removeAttribute('nowrap');
    }

    // Table obsolete HTML4 attributes
    if (tag === 'table' || tag === 'td' || tag === 'th' || tag === 'tr') {
      el.removeAttribute('border');
      el.removeAttribute('cellpadding');
      el.removeAttribute('cellspacing');
      el.removeAttribute('frame');
      el.removeAttribute('rules');
      el.removeAttribute('summary');
      for (const dim of ['width', 'height']) {
        if (el.hasAttribute(dim)) {
          const val = el.getAttribute(dim)?.trim();
          if (val) {
            appendInlineStyle(el, `${dim}: ${/^\d+$/.test(val) ? `${val}px` : val}`);
          }
          el.removeAttribute(dim);
        }
      }
    }

    // Image requirements & obsolete attributes
    if (tag === 'img') {
      el.removeAttribute('border');
      el.removeAttribute('hspace');
      el.removeAttribute('vspace');
      el.removeAttribute('name');
      for (const dim of ['width', 'height']) {
        if (el.hasAttribute(dim)) {
          const val = el.getAttribute(dim)?.trim() || '';
          if (!/^\d+$/.test(val)) {
            if (val) appendInlineStyle(el, `${dim}: ${val}`);
            el.removeAttribute(dim);
          }
        }
      }
      if (!el.hasAttribute('alt')) {
        el.setAttribute('alt', '');
      }
    }

    if (tag === 'br') {
      el.removeAttribute('clear');
    }
    if (tag === 'hr') {
      el.removeAttribute('noshade');
      el.removeAttribute('size');
      el.removeAttribute('width');
    }
    if (tag === 'ul') {
      el.removeAttribute('type');
      el.removeAttribute('compact');
    }
    if (tag === 'ol' || tag === 'dl') {
      el.removeAttribute('compact');
    }

    // Fix invalid data-* attribute names (HTM_061: uppercase or ':' not allowed)
    for (const attr of Array.from(el.attributes)) {
      if (attr.name.startsWith('data-') && /[A-Z:]/.test(attr.name)) {
        const cleanName = attr.name.toLowerCase().replace(/:/g, '-');
        const val = attr.value;
        el.removeAttribute(attr.name);
        if (/^data-[a-z0-9._-]+$/.test(cleanName) && !el.hasAttribute(cleanName)) {
          el.setAttribute(cleanName, val);
        }
      }
    }

    // Sanitize inline CSS declarations to prevent CSS-008
    if (el.hasAttribute('style')) {
      const cleaned = filterInlineStyle(el.getAttribute('style') || '');
      if (cleaned) {
        el.setAttribute('style', cleaned);
      } else {
        el.removeAttribute('style');
      }
    }
  }
}

/**
 * Wraps body HTML in a standard, fully compliant EPUB 3 / XHTML 1.1 document structure.
 * Guarantees well-formed XML: self-closing void elements (img, br, hr), valid entities,
 * and matched tags, preventing "Unexpected closing tag" XML parser errors in e-readers.
 */
export function wrapInXhtml(
  bodyContent: string,
  title: string = 'Chapter',
  cssHrefs: string[] = [],
  options?: WrapInXhtmlOptions
): string {
  const safeTitle = escapeXml(title || 'Chapter');
  const safeContent = bodyContent || '<p>&#160;</p>';
  const safeLang = escapeXml(options?.lang?.trim() || 'en');
  const headStyle = options?.headStyle?.trim();

  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    try {
      const parser = new DOMParser();
      // Parse content into HTML DOM so HTML5 parser normalizes unclosed/mismatched tags and entities
      const doc = parser.parseFromString(
        `<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${safeLang}" lang="${safeLang}">
  <head>
    <meta charset="utf-8" />
    <title>${safeTitle}</title>
  </head>
  <body>${safeContent}</body>
</html>`,
        'text/html'
      );

      // Append CSS link tags and optional inline style to <head>
      const head = doc.head;
      for (const href of cssHrefs) {
        if (href) {
          const link = doc.createElement('link');
          link.setAttribute('rel', 'stylesheet');
          link.setAttribute('type', 'text/css');
          link.setAttribute('href', href);
          head.appendChild(link);
        }
      }
      if (headStyle) {
        const styleEl = doc.createElement('style');
        styleEl.setAttribute('type', 'text/css');
        styleEl.textContent = headStyle;
        head.appendChild(styleEl);
      }

      // Configure root <html> element with required XHTML and EPUB namespaces
      const root = doc.documentElement;
      root.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
      root.setAttribute('xmlns:epub', 'http://www.idpf.org/2007/ops');
      if (!root.getAttribute('xml:lang')) {
        root.setAttribute('xml:lang', safeLang);
      }
      if (!root.getAttribute('lang')) {
        root.setAttribute('lang', safeLang);
      }

      // Normalize obsolete HTML4 elements/attributes, inline styles, and editor artifacts
      normalizeHtmlForEpub3(doc);

      // Serialize DOM tree to XML (which outputs self-closing <img />, <br />, <hr />, and escaped text)
      const serializer = new XMLSerializer();
      let serialized = serializer.serializeToString(doc);

      // Normalize XML declaration and DOCTYPE
      serialized = serialized.replace(/^<\?xml[^>]*\?>\s*/i, '');
      serialized = serialized.replace(/^<!DOCTYPE\s+html[^>]*>\s*/i, '');

      // Replace any residual named entities with XML-compatible numeric character references
      serialized = sanitizeXmlEntities(serialized);

      const finalXhtml = `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n` + serialized;

      // Validate well-formedness with XML parser
      const testDoc = parser.parseFromString(finalXhtml, 'application/xhtml+xml');
      const parserError = testDoc.querySelector('parsererror');
      if (!parserError) {
        return finalXhtml;
      }
      console.warn('XHTML XML validation encountered an issue, applying fallback self-closing fixes:', parserError.textContent);
    } catch (err) {
      console.warn('Error during DOM-based XHTML serialization, falling back to regex sanitizer:', err);
    }
  }

  // Fallback regex-based serialization for non-DOM environments or unexpected parser failures
  const cssLinks = cssHrefs
    .map(href => `    <link rel="stylesheet" type="text/css" href="${href}" />`)
    .join('\n');
  const styleBlock = headStyle ? `    <style type="text/css">\n${headStyle}\n    </style>` : '';

  let sanitizedBody = sanitizeXmlEntities(safeContent);
  sanitizedBody = selfCloseVoidElements(sanitizedBody);

  return `<?xml version="1.0" encoding="utf-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="${safeLang}" lang="${safeLang}">
  <head>
    <meta charset="utf-8" />
    <title>${safeTitle}</title>
${cssLinks ? cssLinks + '\n' : ''}${styleBlock ? styleBlock + '\n' : ''}  </head>
  <body>
${sanitizedBody}
  </body>
</html>`;
}

/**
 * Sanitizes a full XHTML/HTML asset (e.g. non-spine HTML files) for EPUB 3 compliance:
 * normalizes obsolete HTML4 tags/attributes, inline CSS, and undeclared XML entities.
 */
export function sanitizeXhtmlDocument(rawHtml: string): string {
  if (!rawHtml) return '';
  if (typeof DOMParser !== 'undefined' && typeof XMLSerializer !== 'undefined') {
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(rawHtml, 'text/html');
      const root = doc.documentElement;
      root.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
      root.setAttribute('xmlns:epub', 'http://www.idpf.org/2007/ops');
      normalizeHtmlForEpub3(doc);
      const serializer = new XMLSerializer();
      let serialized = serializer.serializeToString(doc);
      serialized = serialized.replace(/^<\?xml[^>]*\?>\s*/i, '');
      serialized = serialized.replace(/^<!DOCTYPE\s+html[^>]*>\s*/i, '');
      serialized = sanitizeXmlEntities(serialized);
      const finalXhtml = `<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n` + serialized;
      const testDoc = parser.parseFromString(finalXhtml, 'application/xhtml+xml');
      if (!testDoc.querySelector('parsererror')) {
        return finalXhtml;
      }
    } catch {
      // Fall through to entity sanitization
    }
  }
  return selfCloseVoidElements(sanitizeXmlEntities(rawHtml));
}

/**
 * Helper to escape XML special characters
 */
export function escapeXml(str: string): string {
  return (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

