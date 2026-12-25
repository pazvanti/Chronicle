import JSZip from 'jszip';
import { EpubBook, EpubManifestItem, EpubTocItem } from '../../types/project';
import { escapeXml, restoreAssetUrls, sanitizeXhtmlDocument, wrapInXhtml } from './htmlUtils';
import { resolvePath, getRelativePath, getDirectory } from './pathUtils';
import { stripCommentsFromHtml } from './commentHighlightService';

const VALID_UUID_URN_RE = /^urn:uuid:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Generates a deterministic RFC-4122-shaped UUID URN from an arbitrary seed string,
 * or a random UUID v4 when no seed is available.
 */
function deterministicUuidUrn(seed: string): string {
  // Four independent 32-bit FNV-1a-style hashes to fill 128 bits
  const hashes = [0x811c9dc5, 0x9e3779b9, 0x85ebca6b, 0xc2b2ae35];
  for (let i = 0; i < seed.length; i++) {
    const ch = seed.charCodeAt(i);
    for (let h = 0; h < 4; h++) {
      hashes[h] = Math.imul(hashes[h] ^ (ch + h * 31), 0x01000193) >>> 0;
    }
  }
  const bytes = new Uint8Array(16);
  for (let h = 0; h < 4; h++) {
    const val = hashes[h];
    bytes[h * 4] = (val >>> 24) & 0xff;
    bytes[h * 4 + 1] = (val >>> 16) & 0xff;
    bytes[h * 4 + 2] = (val >>> 8) & 0xff;
    bytes[h * 4 + 3] = val & 0xff;
  }
  // Set version 4 and RFC 4122 variant bits
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  return `urn:uuid:${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

/**
 * Ensures any `urn:uuid:...` or missing book identifier is a valid RFC-4122 UUID URN
 * (preventing EpubCheck OPF-085 warnings). Non-UUID identifiers (e.g. ISBNs/URIs) are preserved.
 */
export function normalizeBookIdentifier(rawIdentifier?: string): string {
  const trimmed = rawIdentifier?.trim() || '';
  if (!trimmed) {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
      return `urn:uuid:${crypto.randomUUID()}`;
    }
    return deterministicUuidUrn(`chronicle-book-${Date.now()}-${Math.random()}`);
  }
  if (/^urn:uuid:/i.test(trimmed)) {
    if (VALID_UUID_URN_RE.test(trimmed)) {
      return trimmed;
    }
    return deterministicUuidUrn(trimmed);
  }
  return trimmed;
}

/**
 * Updates OPF manifest item `properties` for EPUB 3 content document features
 * (svg, mathml, scripted) per EPUBCheck OPF-014 / OPF-015 rules.
 */
function updateContentDocProperties(existingProps: string | undefined, xhtml: string): string | undefined {
  const propSet = new Set(
    (existingProps || '')
      .split(/\s+/)
      .filter(p => p && p !== 'svg' && p !== 'mathml' && p !== 'scripted')
  );
  if (/<svg[\s>]/i.test(xhtml)) propSet.add('svg');
  if (/<math[\s>]/i.test(xhtml)) propSet.add('mathml');
  if (/<script[\s>]/i.test(xhtml)) propSet.add('scripted');
  return propSet.size > 0 ? Array.from(propSet).join(' ') : undefined;
}

/**
 * Builds and packages a fully compliant EPUB 3 / EPUB 2 file and returns a Blob for download.
 */
export async function exportEpub(book: EpubBook): Promise<Blob> {
  const zip = new JSZip();

  // 1. First Entry: mimetype (MUST BE UNCOMPRESSED / STORE)
  zip.file('mimetype', 'application/epub+zip', {
    compression: 'STORE',
  });

  // 2. META-INF/container.xml
  const opfFullPath = book.opfPath || 'OEBPS/content.opf';
  const opfDir = getDirectory(opfFullPath);

  const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="${opfFullPath}" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

  zip.folder('META-INF')?.file('container.xml', containerXml);

  // 3. Ensure TOC files (nav.xhtml and toc.ncx) are registered in manifest
  const navHref = book.navPath ? getRelativePath(opfFullPath, book.navPath) : 'nav.xhtml';
  const navFullPath = resolvePath(opfDir, navHref);

  const ncxHref = book.tocPath ? getRelativePath(opfFullPath, book.tocPath) : 'toc.ncx';
  const ncxFullPath = resolvePath(opfDir, ncxHref);

  const manifest: Record<string, EpubManifestItem> = { ...book.manifest };
  const normalizedIdentifier = normalizeBookIdentifier(book.metadata.identifier);

  // Register Nav item (ensure only a single manifest item has properties="nav")
  const navId =
    Object.keys(manifest).find(k => manifest[k].properties?.split(/\s+/).includes('nav')) ||
    Object.keys(manifest).find(k => manifest[k].fullPath === navFullPath || manifest[k].href === navHref) ||
    'nav';
  for (const k of Object.keys(manifest)) {
    if (k !== navId && manifest[k].properties?.split(/\s+/).includes('nav')) {
      const remaining = manifest[k].properties!.split(/\s+/).filter(p => p && p !== 'nav').join(' ');
      manifest[k] = { ...manifest[k], properties: remaining || undefined };
    }
  }
  manifest[navId] = {
    id: navId,
    href: navHref,
    fullPath: navFullPath,
    mediaType: 'application/xhtml+xml',
    properties: 'nav',
  };

  // Register NCX item
  const ncxId =
    Object.keys(manifest).find(k => manifest[k].mediaType === 'application/x-dtbncx+xml') ||
    Object.keys(manifest).find(k => manifest[k].fullPath === ncxFullPath || manifest[k].href === ncxHref) ||
    'ncx';
  manifest[ncxId] = {
    id: ncxId,
    href: ncxHref,
    fullPath: ncxFullPath,
    mediaType: 'application/x-dtbncx+xml',
  };

  // 4. Ensure Cover Image is in manifest with properties="cover-image"
  if (book.coverManifestId && manifest[book.coverManifestId]) {
    manifest[book.coverManifestId] = {
      ...manifest[book.coverManifestId],
      properties: manifest[book.coverManifestId].properties
        ? Array.from(new Set([...manifest[book.coverManifestId].properties!.split(' '), 'cover-image'])).join(' ')
        : 'cover-image',
    };
  }

  // Track all paths written explicitly so asset pass never overwrites chapters/nav/ncx
  const writtenPaths = new Set<string>([navFullPath, ncxFullPath]);
  const chapterMap = new Map(book.chapters.map(c => [c.id, c]));
  const spineChapterPaths = new Set<string>();
  for (const spineItem of book.spine) {
    const ch = chapterMap.get(spineItem.idref);
    if (ch) spineChapterPaths.add(ch.fullPath);
  }

  // 5. Generate and add Nav Document (nav.xhtml - EPUB3)
  const navHtml = generateNavXhtml(book.metadata.title, book.toc, navFullPath, book, spineChapterPaths);
  manifest[navId] = {
    ...manifest[navId],
    properties: updateContentDocProperties(manifest[navId].properties, navHtml),
  };
  zip.file(navFullPath, navHtml);

  // 6. Generate and add NCX Document (toc.ncx - EPUB2)
  const ncxXml = generateTocNcx(
    book.metadata.title,
    normalizedIdentifier,
    book.toc,
    ncxFullPath,
    book,
    spineChapterPaths
  );
  zip.file(ncxFullPath, ncxXml);

  // 7. Write all Chapter XHTML files
  const cssAssets = book.assets.filter(a => a.mediaType.includes('css') || a.fullPath.toLowerCase().endsWith('.css'));

  for (const spineItem of book.spine) {
    const chapter = chapterMap.get(spineItem.idref);
    if (chapter) {
      // Restore asset URLs & strip internal author comment highlights
      const strippedContent = stripCommentsFromHtml(chapter.content);
      const cleanedBody = restoreAssetUrls(strippedContent, chapter.fullPath, book.assets);
      const cssHrefs = cssAssets.map(a => getRelativePath(chapter.fullPath, a.fullPath));
      const fullXhtml = wrapInXhtml(cleanedBody, chapter.title, cssHrefs, { lang: book.metadata.language });
      zip.file(chapter.fullPath, fullXhtml);
      writtenPaths.add(chapter.fullPath);

      const chapterHref = getRelativePath(opfFullPath, chapter.fullPath);
      const existingEntry = manifest[chapter.id];
      manifest[chapter.id] = {
        id: chapter.id,
        href: chapterHref,
        fullPath: chapter.fullPath,
        mediaType: 'application/xhtml+xml',
        properties: updateContentDocProperties(existingEntry?.properties, fullXhtml),
      };
    }
  }

  // 8. Write all Assets (Images, CSS, Fonts, Cover, etc.)
  const textDecoder = new TextDecoder('utf-8');
  for (const asset of book.assets) {
    // If it's a chapter or nav or ncx, handled separately
    if (chapterMap.has(asset.id) || asset.id === navId || asset.id === ncxId || writtenPaths.has(asset.fullPath)) {
      continue;
    }

    const bytes = asset.data ?? book.rawFiles.get(asset.fullPath);
    if (!bytes) continue;

    // Sanitize any non-spine XHTML/HTML asset for EPUB 3 XML & HTML5 compliance
    const isHtmlAsset =
      asset.mediaType === 'application/xhtml+xml' ||
      asset.mediaType === 'text/html' ||
      /\.(xhtml|html|htm)$/i.test(asset.fullPath);

    if (isHtmlAsset) {
      const rawHtml = textDecoder.decode(bytes);
      const sanitizedHtml = sanitizeXhtmlDocument(rawHtml);
      zip.file(asset.fullPath, sanitizedHtml);
      if (manifest[asset.id]) {
        manifest[asset.id] = {
          ...manifest[asset.id],
          properties: updateContentDocProperties(manifest[asset.id].properties, sanitizedHtml),
        };
      }
    } else {
      zip.file(asset.fullPath, bytes);
    }
    writtenPaths.add(asset.fullPath);
  }

  // Fallback: write any rawFiles referenced in manifest that were not in book.assets
  for (const item of Object.values(manifest)) {
    if (!writtenPaths.has(item.fullPath) && book.rawFiles.has(item.fullPath)) {
      const bytes = book.rawFiles.get(item.fullPath)!;
      const isHtmlAsset =
        item.mediaType === 'application/xhtml+xml' ||
        item.mediaType === 'text/html' ||
        /\.(xhtml|html|htm)$/i.test(item.fullPath);
      if (isHtmlAsset) {
        const sanitizedHtml = sanitizeXhtmlDocument(textDecoder.decode(bytes));
        zip.file(item.fullPath, sanitizedHtml);
        manifest[item.id] = {
          ...item,
          properties: updateContentDocProperties(item.properties, sanitizedHtml),
        };
      } else {
        zip.file(item.fullPath, bytes);
      }
      writtenPaths.add(item.fullPath);
    }
  }

  // Prune manifest items whose files were not written or have duplicate hrefs (prevents RSC-001 & OPF-074)
  const sanitizedManifest: Record<string, EpubManifestItem> = {};
  const seenHrefs = new Set<string>();
  for (const [id, item] of Object.entries(manifest)) {
    if (!writtenPaths.has(item.fullPath)) continue;
    const normalizedHref = getRelativePath(opfFullPath, item.fullPath);
    if (seenHrefs.has(normalizedHref)) continue;
    seenHrefs.add(normalizedHref);
    sanitizedManifest[id] = { ...item, href: normalizedHref };
  }

  // 9. Generate and add OPF Package Document (content.opf)
  const opfXml = generateOpfXml(book, sanitizedManifest, ncxId, normalizedIdentifier);
  zip.file(opfFullPath, opfXml);

  // 10. Generate EPUB Zip Blob
  return await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
    compression: 'DEFLATE',
    compressionOptions: { level: 9 },
  });
}

/**
 * Generates OPF XML Document
 */
function generateOpfXml(
  book: EpubBook,
  manifest: Record<string, EpubManifestItem>,
  ncxId: string,
  normalizedIdentifier: string
): string {
  const meta = book.metadata;
  const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const lang = meta.language?.trim() || 'en';
  const title = meta.title?.trim() || 'Untitled';
  const creator = meta.creator?.trim() || 'Unknown';
  const publisher = meta.publisher?.trim() || '';
  const pubdate = meta.pubdate?.trim() || nowIso.substring(0, 10);
  const rights = meta.rights?.trim() || '';
  const description = meta.description?.trim() || '';

  const manifestEntries = Object.values(manifest)
    .map(item => {
      const propsAttr = item.properties ? ` properties="${escapeXml(item.properties)}"` : '';
      return `    <item id="${escapeXml(item.id)}" href="${escapeXml(item.href)}" media-type="${escapeXml(item.mediaType)}"${propsAttr}/>`;
    })
    .join('\n');

  const seenSpineIds = new Set<string>();
  const spineEntries = book.spine
    .filter(item => {
      if (!manifest[item.idref] || seenSpineIds.has(item.idref)) return false;
      seenSpineIds.add(item.idref);
      return true;
    })
    .map(item => {
      const linearAttr = item.linear ? ` linear="${escapeXml(item.linear)}"` : '';
      return `    <itemref idref="${escapeXml(item.idref)}"${linearAttr}/>`;
    })
    .join('\n');

  const publisherXml = publisher ? `    <dc:publisher>${escapeXml(publisher)}</dc:publisher>\n` : '';
  const rightsXml = rights ? `    <dc:rights>${escapeXml(rights)}</dc:rights>\n` : '';
  const descriptionXml = description ? `    <dc:description>${escapeXml(description)}</dc:description>\n` : '';

  const subjectsXml = (meta.subjects || [])
    .map(s => s.trim())
    .filter(Boolean)
    .map(s => `    <dc:subject>${escapeXml(s)}</dc:subject>`)
    .join('\n');

  const coverMetaXml =
    book.coverManifestId && manifest[book.coverManifestId]
      ? `    <meta name="cover" content="${escapeXml(book.coverManifestId)}"/>`
      : '';

  const series = meta.series?.trim() || '';
  const seriesIndex = meta.seriesIndex?.trim() || '';
  const seriesXml = series
    ? `    <meta property="belongs-to-collection" id="series">${escapeXml(series)}</meta>\n    <meta refines="#series" property="collection-type">series</meta>${
        seriesIndex ? `\n    <meta refines="#series" property="group-position">${escapeXml(seriesIndex)}</meta>` : ''
      }`
    : '';

  return `<?xml version="1.0" encoding="utf-8"?>
<package version="3.0" unique-identifier="BookId" xmlns="http://www.idpf.org/2007/opf" xml:lang="${escapeXml(lang)}">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:opf="http://www.idpf.org/2007/opf">
    <dc:identifier id="BookId">${escapeXml(normalizedIdentifier)}</dc:identifier>
    <dc:title>${escapeXml(title)}</dc:title>
    <dc:creator id="creator">${escapeXml(creator)}</dc:creator>
    <meta refines="#creator" property="role" scheme="marc:relators">aut</meta>
    <dc:language>${escapeXml(lang)}</dc:language>
${publisherXml}    <dc:date>${escapeXml(pubdate)}</dc:date>
${rightsXml}${descriptionXml}${subjectsXml ? subjectsXml + '\n' : ''}${coverMetaXml ? coverMetaXml + '\n' : ''}${seriesXml ? seriesXml + '\n' : ''}    <meta property="dcterms:modified">${nowIso}</meta>
  </metadata>
  <manifest>
${manifestEntries}
  </manifest>
  <spine toc="${escapeXml(ncxId)}">
${spineEntries}
  </spine>
</package>`;
}

/**
 * Resolves effective TOC items, falling back to spine chapters if book.toc is empty.
 */
function resolveEffectiveToc(toc: EpubTocItem[], book: EpubBook): EpubTocItem[] {
  if (toc && toc.length > 0) return toc;
  const chapterMap = new Map(book.chapters.map(c => [c.id, c]));
  const orderedChapters = book.spine
    .map(s => chapterMap.get(s.idref))
    .filter((c): c is NonNullable<typeof c> => Boolean(c));
  const list = orderedChapters.length > 0 ? orderedChapters : book.chapters;
  return list.map((ch, idx) => ({
    id: `toc-${idx + 1}`,
    title: ch.title?.trim() || `Chapter ${idx + 1}`,
    href: ch.href,
    chapterId: ch.id,
    level: 1,
  }));
}

/**
 * Resolves a TOC item's target href relative to baseDir if it points to a spine item.
 * Returns null if the target is not in the spine (preventing RSC-011 errors).
 */
function resolveSpineTocHref(
  item: EpubTocItem,
  baseDir: string,
  book: EpubBook,
  spineChapterPaths: Set<string>
): string | null {
  const matchingChapter = book.chapters.find(c => c.id === item.chapterId);
  if (matchingChapter && spineChapterPaths.has(matchingChapter.fullPath)) {
    const fragmentIdx = item.href ? item.href.indexOf('#') : -1;
    const fragment = fragmentIdx !== -1 ? item.href.slice(fragmentIdx) : '';
    return getRelativePath(baseDir, matchingChapter.fullPath) + fragment;
  }
  if (item.href) {
    const [hrefPath, fragmentPart] = item.href.split('#');
    const resolved = resolvePath(baseDir, hrefPath);
    if (spineChapterPaths.has(resolved)) {
      return getRelativePath(baseDir, resolved) + (fragmentPart ? `#${fragmentPart}` : '');
    }
  }
  return null;
}

/**
 * Generates EPUB 3 nav.xhtml document
 */
function generateNavXhtml(
  title: string,
  toc: EpubTocItem[],
  navFullPath: string,
  book: EpubBook,
  spineChapterPaths: Set<string>
): string {
  const navDir = getDirectory(navFullPath);
  let effectiveToc = resolveEffectiveToc(toc, book);

  function renderTocList(items: EpubTocItem[]): string {
    const rendered = items
      .map(item => {
        const targetHref = resolveSpineTocHref(item, navDir, book, spineChapterPaths);
        const itemTitle = item.title?.trim() || 'Untitled';
        const childrenHtml = item.children && item.children.length > 0 ? renderTocList(item.children) : '';
        if (!targetHref && !childrenHtml) {
          return '';
        }
        const labelHtml = targetHref
          ? `<a href="${escapeXml(targetHref)}">${escapeXml(itemTitle)}</a>`
          : `<span>${escapeXml(itemTitle)}</span>`;
        return `        <li>${labelHtml}${childrenHtml ? '\n' + childrenHtml : ''}</li>`;
      })
      .filter(Boolean);

    if (rendered.length === 0) return '';
    return `<ol>\n${rendered.join('\n')}\n      </ol>`;
  }

  let tocListHtml = renderTocList(effectiveToc);
  if (!tocListHtml) {
    effectiveToc = resolveEffectiveToc([], book);
    tocListHtml = renderTocList(effectiveToc) || '<ol><li><span>Book</span></li></ol>';
  }

  const chapterMap = new Map(book.chapters.map(c => [c.id, c]));
  const firstSpineChapter = book.spine
    .map(s => chapterMap.get(s.idref))
    .find((c): c is NonNullable<typeof c> => Boolean(c));
  const firstChapterHref = firstSpineChapter ? getRelativePath(navDir, firstSpineChapter.fullPath) : '';

  // Only include links to spine items inside landmarks (referencing nav.xhtml itself triggers RSC-011)
  const landmarksHtml = firstChapterHref
    ? `
    <nav epub:type="landmarks" id="landmarks" hidden="">
      <h2>Landmarks</h2>
      <ol>
        <li><a epub:type="bodymatter" href="${escapeXml(firstChapterHref)}">Start of Content</a></li>
      </ol>
    </nav>`
    : '';

  const navBody = `    <nav epub:type="toc" id="toc">
      <h1>Table of Contents</h1>
      ${tocListHtml}
    </nav>${landmarksHtml}`;

  const headStyle = `nav ol { list-style-type: none; padding-left: 1.5rem; }
      nav li { margin: 0.5rem 0; }
      nav a { text-decoration: none; color: inherit; }`;

  return wrapInXhtml(navBody, `${title || 'Book'} - Table of Contents`, [], {
    lang: book.metadata.language,
    headStyle,
  });
}

/**
 * Calculates maximum nesting depth of TOC items
 */
function getTocDepth(items: EpubTocItem[]): number {
  let max = 1;
  for (const item of items) {
    if (item.children && item.children.length > 0) {
      max = Math.max(max, 1 + getTocDepth(item.children));
    }
  }
  return max;
}

/**
 * Generates EPUB 2 toc.ncx document
 */
function generateTocNcx(
  title: string,
  normalizedIdentifier: string,
  toc: EpubTocItem[],
  ncxFullPath: string,
  book: EpubBook,
  spineChapterPaths: Set<string>
): string {
  const ncxDir = getDirectory(ncxFullPath);
  let effectiveToc = resolveEffectiveToc(toc, book);
  const chapterMap = new Map(book.chapters.map(c => [c.id, c]));
  const firstSpineChapter = book.spine
    .map(s => chapterMap.get(s.idref))
    .find((c): c is NonNullable<typeof c> => Boolean(c));
  const fallbackHref = firstSpineChapter ? getRelativePath(ncxDir, firstSpineChapter.fullPath) : '';
  let playOrder = 1;

  function renderNavPoints(items: EpubTocItem[]): string {
    return items
      .map(item => {
        const resolvedHref = resolveSpineTocHref(item, ncxDir, book, spineChapterPaths);
        const childrenXml = item.children && item.children.length > 0 ? renderNavPoints(item.children) : '';
        if (!resolvedHref && !childrenXml) return '';
        const targetHref = resolvedHref || fallbackHref;
        if (!targetHref) return '';
        const itemTitle = item.title?.trim() || 'Untitled';
        const currentOrder = playOrder++;

        return `    <navPoint id="navPoint-${currentOrder}" playOrder="${currentOrder}">
      <navLabel>
        <text>${escapeXml(itemTitle)}</text>
      </navLabel>
      <content src="${escapeXml(targetHref)}"/>${childrenXml ? '\n' + childrenXml : ''}
    </navPoint>`;
      })
      .filter(Boolean)
      .join('\n');
  }

  let navMapBody = renderNavPoints(effectiveToc);
  if (!navMapBody) {
    effectiveToc = resolveEffectiveToc([], book);
    playOrder = 1;
    navMapBody = renderNavPoints(effectiveToc);
  }
  const depth = getTocDepth(effectiveToc);

  return `<?xml version="1.0" encoding="utf-8"?>
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
  <head>
    <meta name="dtb:uid" content="${escapeXml(normalizedIdentifier)}"/>
    <meta name="dtb:depth" content="${depth}"/>
    <meta name="dtb:totalPageCount" content="0"/>
    <meta name="dtb:maxPageNumber" content="0"/>
  </head>
  <docTitle>
    <text>${escapeXml(title?.trim() || 'Untitled')}</text>
  </docTitle>
  <navMap>
${navMapBody}
  </navMap>
</ncx>`;
}
