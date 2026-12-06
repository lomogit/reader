import type { FoliateBook } from 'foliate-js/view.js';

/** Where a link inside the book leads. */
export type LinkTarget =
  | { kind: 'broken' }
  /** `element` is the place the link names, when it names one inside its chapter. */
  | { kind: 'place'; element: Element | null };

/** Longer than this, a "note" is a chapter: go there instead of showing it in a box. */
const MAX_NOTE_LENGTH = 3000;
const INLINE = 'a, span, sup, sub, em, strong, i, b, small, big, abbr, cite, code, font';
const NOTE_REF_TYPES = ['noteref', 'biblioref', 'glossref'];
const NOTE_REF_ROLES = ['doc-noteref', 'doc-biblioref', 'doc-glossref'];
const BACKLINK = 'backlink';
const OPS = 'http://www.idpf.org/2007/ops';

/** "3", "[3]", "(12)", "*": how note markers look when a book does not say what they are. */
export function isNoteMarker(text: string | null | undefined): boolean {
  return /^\s*[[(]?\s*(\d{1,4}|[*†‡§]{1,3})\s*[\])]?\s*$/.test(text ?? '');
}

function words(value: string | null): string[] {
  return value?.split(/\s+/).filter(Boolean) ?? [];
}

function isRaised(element: Element | null): boolean {
  if (!element) return false;
  if (element.matches('sup')) return true;
  const align = element.ownerDocument.defaultView?.getComputedStyle(element).verticalAlign ?? '';
  return align === 'super' || align === 'top' || align === 'text-top';
}

/** Whether a link points to a note: by what the book says it is, else by how it looks. */
export function looksLikeNoteReference(link: Element): boolean {
  const types = words(link.getAttributeNS(OPS, 'type') ?? link.getAttribute('epub:type'));
  const roles = words(link.getAttribute('role'));
  if (types.includes(BACKLINK) || roles.includes(`doc-${BACKLINK}`)) return false;
  if (NOTE_REF_TYPES.some((type) => types.includes(type)) || NOTE_REF_ROLES.some((role) => roles.includes(role))) {
    return true;
  }
  const inside = Array.from(link.querySelectorAll('*'));
  if (isRaised(link) || isRaised(link.parentElement) || inside.some(isRaised)) return true;
  return isNoteMarker(link.textContent) || inside.some((element) => isNoteMarker(element.textContent));
}

/**
 * Finds where an internal link leads without going there. Broken: the chapter or
 * the named place inside it is not in the book (common in books converted from PDF).
 */
export async function findLinkTarget(book: FoliateBook, href: string): Promise<LinkTarget> {
  const resolved = await Promise.resolve(book.resolveHref?.(href)).catch(() => null);
  if (!resolved || !(resolved.index >= 0) || !book.sections[resolved.index]) return { kind: 'broken' };
  const named = href.includes('#') && href.split('#')[1] !== '';
  const section = book.sections[resolved.index];
  if (!named || !resolved.anchor || !section?.createDocument) return { kind: 'place', element: null };
  const doc = await section.createDocument();
  const anchor = resolved.anchor(doc);
  if (!anchor) return { kind: 'broken' };
  return { kind: 'place', element: isElement(anchor) ? anchor : null };
}

function isElement(value: unknown): value is Element {
  return typeof value === 'object' && value !== null && (value as Node).nodeType === 1;
}

/** The blocks a note's text is made of. */
const BLOCK = 'p, div, li, dd, dt, aside, blockquote, h1, h2, h3, h4, h5, h6';
const NOTE_BLOCK = 'li, aside, dd, [role~="doc-footnote"], [role~="doc-endnote"]';
/** A note numbered in a list goes on for at most this many paragraphs. */
const MAX_NOTE_PARAGRAPHS = 12;
/**
 * The number on a note link: "[23]", "23", or "в[3]" from a book where conversion
 * pulled a letter of the word into the link.
 */
export function markerOfLink(text: string): string | null {
  const bracketed = /[[(]\s*(\d{1,4}|[*†‡§]{1,3})\s*[\])]/.exec(text);
  if (bracketed?.[1]) return bracketed[1];
  return /^\s*(\d{1,4}|[*†‡§]{1,3})\s*$/.exec(text)?.[1] ?? null;
}

/** The number a note's text starts with: "[23] Kisangani…", "23. Kisangani…"; null for plain text. */
export function markerAtStart(text: string): string | null {
  const match = /^\s*(?:[[(]\s*(\d{1,4}|[*†‡§]{1,3})\s*[\])]|(\d{1,4})[.)](?=\s))/.exec(text);
  return match?.[1] ?? match?.[2] ?? null;
}

function markerOfBlock(block: Element): string | null {
  const text = block.textContent ?? '';
  const marker = markerAtStart(text);
  if (marker) return marker;
  // <p><sup>23</sup> Kisangani…</p>
  const first = block.querySelector('sup, a, span');
  const firstText = first?.textContent?.trim() ?? '';
  if (first && isNoteMarker(firstText) && text.trimStart().startsWith(firstText)) return markerOfLink(firstText);
  return null;
}

/** Text blocks in reading order: the innermost ones, so a wrapper and its paragraphs are not counted twice. */
function textBlocks(doc: Document): Element[] {
  return Array.from(doc.body?.querySelectorAll(BLOCK) ?? []).filter((block) => !block.querySelector(BLOCK));
}

function isHeading(block: Element): boolean {
  return /^h[1-6]$/i.test(block.localName);
}

/** The block a link's target is in, or the note right after an anchor standing alone. */
function blockOf(target: Element): Element | null {
  let block: Element = target;
  // The link may name an empty anchor or a marker inside the note: the note is the block around it.
  while (block.matches(INLINE) && block.parentElement) block = block.parentElement;
  block = block.closest(NOTE_BLOCK) ?? block;
  // FB2: each note is a section of its own, with its number as the title.
  if (block.matches('section') && !block.querySelector('section') && block.querySelector(':scope > p')) return block;
  if (block.matches('body, html, section, article') || block.textContent?.trim() === '') {
    // An anchor standing alone before its note.
    const next = (target.matches(INLINE) ? target : block).nextElementSibling;
    if (!next || next.matches(INLINE)) return null;
    block = next;
  }
  return block;
}

/**
 * In a list of notes numbered in their text ("[23] …"), the note with the link's number,
 * with the paragraphs that continue it. Books made from PDF link to the page the notes
 * are printed on, not to the note: the page may start inside another note.
 *
 * @returns null when the notes are not numbered (the target is the note), [] when they
 *   are but this one is not there
 */
function numberedNote(block: Element, marker: string): Element[] | null {
  const blocks = textBlocks(block.ownerDocument);
  const at = blocks.findIndex((b) => b === block || b.contains(block) || block.contains(b));
  if (at < 0) return null;
  const numbered = blocks.slice(at, at + 5).some((b) => markerOfBlock(b) !== null);
  if (!numbered) return null;

  // From the target onwards first: the page the link names, then the rest of the notes.
  const order = [...blocks.slice(at), ...blocks.slice(0, at)];
  const first = order.find((b) => markerOfBlock(b) === marker);
  if (!first) return [];
  const note = [first];
  let length = first.textContent?.length ?? 0;
  for (const next of blocks.slice(blocks.indexOf(first) + 1)) {
    if (isHeading(next) || markerOfBlock(next) !== null || note.length >= MAX_NOTE_PARAGRAPHS) break;
    length += next.textContent?.length ?? 0;
    if (length > MAX_NOTE_LENGTH) break;
    note.push(next);
  }
  return note;
}

/** How many sections from the end are searched for a note whose link leads nowhere. */
const NOTE_SECTIONS = 12;

/**
 * For a note link that leads nowhere (books made from PDF): the note with the link's
 * number in the book's own numbered list of notes, which is usually at the end.
 */
export async function findNoteByNumber(
  book: FoliateBook,
  marker: string,
): Promise<{ index: number; element: Element } | null> {
  let searched = 0;
  for (let index = book.sections.length - 1; index >= 0 && searched < NOTE_SECTIONS; index--) {
    const section = book.sections[index];
    if (!section?.createDocument) continue;
    searched++;
    let doc: Document;
    try {
      doc = await section.createDocument();
    } catch {
      continue;
    }
    const blocks = textBlocks(doc);
    const at = blocks.findIndex((block) => markerOfBlock(block) === marker);
    if (at < 0) continue;
    // A list of notes, not a line that happens to start with "[3]".
    const near = [...blocks.slice(Math.max(0, at - 5), at), ...blocks.slice(at + 1, at + 6)];
    const element = blocks[at];
    if (element && near.some((block) => markerOfBlock(block) !== null)) return { index, element };
  }
  return null;
}

/**
 * The note a link points at, as paragraphs of plain text; null when it is not note-sized
 * or cannot be told apart from the text around it.
 *
 * @param marker the number on the link, to find the note among others
 */
export function noteText(target: Element, marker: string | null = null): string[] | null {
  const block = blockOf(target);
  if (!block) return null;
  const numbered = marker && !block.matches(NOTE_BLOCK) ? numberedNote(block, marker) : null;
  if (numbered?.length === 0) return null;
  const blocks = numbered ?? [block];

  const parts = blocks.flatMap((b) =>
    Array.from(b.children).some((child) => child.matches('p, div'))
      ? // Not the note's title (FB2), which is only its number.
        Array.from(b.children)
          .filter((child) => !child.matches('header'))
          .map((child) => child.textContent ?? '')
      : [b.textContent ?? ''],
  );
  const paragraphs = parts.map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const length = paragraphs.reduce((sum, paragraph) => sum + paragraph.length, 0);
  return length > 0 && length <= MAX_NOTE_LENGTH ? paragraphs : null;
}
