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

/** The note a link points at, as paragraphs of plain text; null when it is not note-sized. */
export function noteText(target: Element): string[] | null {
  let block: Element = target;
  // The link may name an empty anchor or a marker inside the note: the note is the block around it.
  while (block.matches(INLINE) && block.parentElement) block = block.parentElement;
  block = block.closest('li, aside, dd, [role~="doc-footnote"], [role~="doc-endnote"]') ?? block;
  if (block.matches('body, html, section, article') || block.textContent?.trim() === '') {
    // An anchor standing alone before its note.
    const next = (target.matches(INLINE) ? target : block).nextElementSibling;
    if (!next || next.matches(INLINE)) return null;
    block = next;
  }

  const parts = Array.from(block.children).some((child) => child.matches('p, div'))
    ? Array.from(block.children, (child) => child.textContent ?? '')
    : [block.textContent ?? ''];
  const paragraphs = parts.map((part) => part.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const length = paragraphs.reduce((sum, paragraph) => sum + paragraph.length, 0);
  return length > 0 && length <= MAX_NOTE_LENGTH ? paragraphs : null;
}
