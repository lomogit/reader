import type { FoliateBook, Section } from 'foliate-js/view.js';

/** How many pages from the start may hold the cover. */
const PAGES_TO_SEARCH = 3;
/** Past the first page, a page with more letters than this is text, not a cover with a title on it. */
const MAX_COVER_TEXT = 300;
/** Smaller pictures are logos and ornaments. */
const MIN_COVER_SIDE = 150;
/** Covers stand upright or nearly square; wide pictures are banners and logos. */
const MIN_HEIGHT_TO_WIDTH = 0.9;

const XLINK = 'http://www.w3.org/1999/xlink';
const IMAGE_TYPES: Record<string, string> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
};

export interface Size {
  width: number;
  height: number;
}

/** The size of a picture, or null when the browser cannot draw it. */
export type Measure = (image: Blob) => Promise<Size | null>;

/** A blob the browser can show as a picture (comics give images with no type). */
export function isImage(blob: Blob | null | undefined): blob is Blob {
  return !!blob && blob.size > 0 && (blob.type === '' || blob.type.startsWith('image/'));
}

/**
 * The book's cover picture: the one its metadata names, else the picture on its
 * cover page, which is how many books have it. Never throws; null when there is none.
 */
export async function coverOf(book: FoliateBook, measure: Measure = measureImage): Promise<Blob | null> {
  try {
    const named = await book.getCover?.();
    // foliate may hand over the cover *page* (XHTML) when the book names only that.
    if (isImage(named)) return named;
  } catch (error) {
    console.warn('Cover from metadata not read', error);
  }
  try {
    return await coverFromPages(book, measure);
  } catch (error) {
    console.warn('Cover page not read', error);
    return null;
  }
}

async function coverFromPages(book: FoliateBook, measure: Measure): Promise<Blob | null> {
  // The page the book itself marks as the cover goes first, then the first few pages.
  const marked = book.landmarks?.find((landmark) => landmark.type?.includes('cover') && landmark.href);
  const markedIndex = marked?.href ? ((await book.resolveHref?.(marked.href))?.index ?? -1) : -1;
  const candidates = [markedIndex, ...Array.from({ length: PAGES_TO_SEARCH }, (_, i) => i)].filter(
    (index, i, all) => index >= 0 && index < book.sections.length && all.indexOf(index) === i,
  );

  for (const index of candidates) {
    const section = book.sections[index];
    if (!section?.createDocument) continue;
    const doc = await section.createDocument();
    // The first page may be the cover with the blurb under it; later pages with text are chapters.
    if (index !== markedIndex && index !== 0 && letters(doc) > MAX_COVER_TEXT) continue;

    let best: { image: Blob; area: number } | null = null;
    for (const src of imageSources(doc)) {
      const image = await loadImage(book, section, src).catch(() => null);
      if (!isImage(image)) continue;
      const size = await measure(image);
      if (!size || !looksLikeCover(size)) continue;
      const area = size.width * size.height;
      if (!best || area > best.area) best = { image, area };
    }
    if (best) return best.image;
  }
  return null;
}

export function looksLikeCover({ width, height }: Size): boolean {
  return Math.min(width, height) >= MIN_COVER_SIDE && height >= width * MIN_HEIGHT_TO_WIDTH;
}

function letters(doc: Document): number {
  return (doc.body ?? doc.documentElement)?.textContent?.replace(/\s+/g, '').length ?? 0;
}

/** The pictures on a page, in order: <img>, and SVG <image> as many EPUB covers are. */
export function imageSources(doc: Document): string[] {
  const sources: string[] = [];
  for (const element of Array.from(doc.querySelectorAll('img, image'))) {
    const src = (
      element.getAttribute('src') ??
      element.getAttribute('href') ??
      element.getAttributeNS(XLINK, 'href')
    )?.trim();
    if (src && !sources.includes(src)) sources.push(src);
  }
  return sources;
}

async function loadImage(book: FoliateBook, section: Section, src: string): Promise<Blob | null> {
  // FB2 and MOBI pages carry their pictures inline already.
  if (/^(blob|data):/i.test(src)) return fetch(src).then((response) => response.blob());
  if (!section.resolveHref || !book.loadBlob) return null;

  const path = decodeURI(section.resolveHref(src.split('#')[0] ?? src));
  const blob = await book.loadBlob(path);
  if (!blob) return null;
  const type =
    book.resources?.getItemByHref?.(path)?.mediaType ||
    blob.type ||
    IMAGE_TYPES[path.split('.').pop()?.toLowerCase() ?? ''] ||
    '';
  return blob.type === type ? blob : new Blob([blob], { type });
}

/** Draws the picture off screen to learn its size; an <img> also covers SVG. */
async function measureImage(image: Blob): Promise<Size | null> {
  if (image.type !== 'image/svg+xml' && typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(image);
      const size = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      return size;
    } catch {
      // Fall through to an <img>, which knows more formats.
    }
  }
  if (typeof Image === 'undefined') return null;
  const url = URL.createObjectURL(image);
  try {
    const element = new Image();
    element.src = url;
    await element.decode();
    return element.naturalWidth && element.naturalHeight
      ? { width: element.naturalWidth, height: element.naturalHeight }
      : null;
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(url);
  }
}
