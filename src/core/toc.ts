import type { FoliateBook, TocItem } from 'foliate-js/view.js';

/**
 * Books converted from PDF sometimes come with a table of contents made of note
 * markers ("[1]", "і[11]", "D"). Such a list, or none at all, is replaced by one
 * built from the chapter headings in the text.
 */

/** An entry that cannot be a chapter's name: a note marker, or a letter or two. */
function isJunkLabel(label: string): boolean {
  return /\[\d+\]/.test(label) || letters(label) < 3;
}

function letters(text: string): number {
  return text.match(/\p{L}/gu)?.length ?? 0;
}

function flatten(items: readonly TocItem[]): TocItem[] {
  return items.flatMap((item) => [item, ...flatten(item.subitems ?? [])]);
}

/** True when the book has no contents, or mostly entries that cannot be chapter names. */
export function isBrokenToc(items: readonly TocItem[] | null | undefined): boolean {
  const all = flatten(items ?? []);
  if (all.length === 0) return true;
  const junk = all.filter((item) => isJunkLabel(item.label ?? '')).length;
  return junk / all.length >= 0.5;
}

/** A heading's text as a chapter name, or null when it is debris from text recognition. */
export function headingLabel(text: string | null | undefined): string | null {
  const label = (text ?? '').replace(/\s+/g, ' ').trim();
  if (letters(label) < 2 || label.length > 120) return null;
  // Titles start with a capital or a number; "члені.." is a broken line, not a chapter.
  const first = label.match(/[\p{L}\p{N}]/u)?.[0] ?? '';
  return /\p{Ll}/u.test(first) ? null : label;
}

/** One entry per section that opens with a heading, linking to the section. */
export async function tocFromHeadings(book: FoliateBook): Promise<TocItem[]> {
  const items: TocItem[] = [];
  for (const [index, section] of book.sections.entries()) {
    if (section.linear === 'no' || !section.createDocument || section.id === undefined) continue;
    const href = String(section.id);
    // Only where the book can find the section by this name again (EPUB; other formats differ).
    if ((await Promise.resolve(book.resolveHref?.(href)).catch(() => null))?.index !== index) continue;
    const doc = await section.createDocument();
    for (const heading of Array.from(doc.querySelectorAll('h1, h2, h3'))) {
      const label = headingLabel(heading.textContent);
      if (label) {
        items.push({ label, href });
        break;
      }
    }
  }
  return items;
}

/** Replaces a broken table of contents with one from the headings. True when it did. */
export async function repairToc(book: FoliateBook): Promise<boolean> {
  if (!isBrokenToc(book.toc)) return false;
  try {
    const built = await tocFromHeadings(book);
    if (built.length < 2) return false;
    book.toc = built;
    return true;
  } catch (error) {
    console.warn('Contents not rebuilt', error);
    return false;
  }
}
