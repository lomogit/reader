/**
 * Page numbers for the whole book. Pages here are screens: how many depends on the
 * window and the font, and the reader only knows it for chapters it has laid out.
 * Those are counted exactly; the rest are estimated from how much text they hold,
 * at the rate measured so far, so the total settles as more of the book is seen.
 */

/** Screens per section, measured under one layout (window size, font, mode). */
export interface PageCounts {
  layout: string;
  screens: Record<number, number>;
}

export interface BookPage {
  /** 1-based. */
  current: number;
  total: number;
  /** True while some chapters are counted from their length, not laid out. */
  estimated: boolean;
}

/** Sections shorter than this many screens (covers, title pages) say little about the rate. */
const MIN_SAMPLE_SCREENS = 3;

/**
 * @param sizes each section's length in bytes, 0 for sections outside the reading order
 * @param screens the screens measured so far, by section index
 * @param index the section on screen
 * @param pageInSection the screen within it, 1-based
 */
export function bookPage(
  sizes: readonly number[],
  screens: Readonly<Record<number, number>>,
  index: number,
  pageInSection: number,
): BookPage {
  const measured = Object.entries(screens)
    .map(([i, count]) => ({ size: sizes[Number(i)] ?? 0, count }))
    .filter((sample) => sample.size > 0 && sample.count > 0);
  const good = measured.filter((sample) => sample.count >= MIN_SAMPLE_SCREENS);
  const samples = good.length ? good : measured;
  const sampleSize = samples.reduce((sum, sample) => sum + sample.size, 0);
  const sampleScreens = samples.reduce((sum, sample) => sum + sample.count, 0);
  const bytesPerScreen = sampleScreens ? sampleSize / sampleScreens : 0;

  let estimated = false;
  const pagesOf = (i: number): number => {
    const known = screens[i];
    if (known !== undefined) return known;
    const size = sizes[i] ?? 0;
    if (size <= 0) return 0;
    estimated = true;
    return bytesPerScreen ? Math.max(1, Math.round(size / bytesPerScreen)) : 1;
  };

  let before = 0;
  for (let i = 0; i < index; i++) before += pagesOf(i);
  let total = 0;
  for (let i = 0; i < sizes.length; i++) total += pagesOf(i);
  const current = before + Math.max(1, pageInSection);
  return { current, total: Math.max(total, current), estimated };
}

/** Keeps a book's page counts between visits; counts from another layout are dropped. */
export function loadPageCounts(bookId: string, layout: string): PageCounts {
  try {
    const stored = JSON.parse(localStorage.getItem(key(bookId)) ?? 'null') as PageCounts | null;
    if (stored?.layout === layout && stored.screens && typeof stored.screens === 'object') return stored;
  } catch {
    // Unreadable or unavailable: start counting afresh.
  }
  return { layout, screens: {} };
}

export function savePageCounts(bookId: string, counts: PageCounts): void {
  try {
    localStorage.setItem(key(bookId), JSON.stringify(counts));
  } catch {
    // Not kept; counted again next time.
  }
}

export function forgetPageCounts(bookId: string): void {
  try {
    localStorage.removeItem(key(bookId));
  } catch {
    // Nothing to forget.
  }
}

const key = (bookId: string) => `reader.pages.${bookId}`;
