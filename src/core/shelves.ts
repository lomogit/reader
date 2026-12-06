import type { BookRecord } from './types';

/**
 * How the reader arranged the library: folders, which folder each book is in,
 * and which books are being read now. Kept apart from the books themselves, so it
 * syncs as one small file, and every entry carries the time it last changed: on
 * two devices the later change wins, entry by entry.
 */

export interface Folder {
  id: string;
  name: string;
  updatedAt: number;
  /** Deleted folders stay as such, so the deletion reaches the other devices. */
  deleted?: boolean;
}

export interface Shelving {
  /** The folder's id; none for a book outside any folder. */
  folder?: string;
  /** Shown first, under "Reading now". */
  reading?: boolean;
  updatedAt: number;
}

export interface Shelves {
  folders: Record<string, Folder>;
  books: Record<string, Shelving>;
}

export function emptyShelves(): Shelves {
  return { folders: {}, books: {} };
}

export function isEmpty(shelves: Shelves): boolean {
  return Object.keys(shelves.folders).length === 0 && Object.keys(shelves.books).length === 0;
}

function newer<T extends { updatedAt: number }>(mine: T | undefined, theirs: T | undefined): T | undefined {
  if (!mine) return theirs;
  if (!theirs) return mine;
  return theirs.updatedAt > mine.updatedAt ? theirs : mine;
}

function mergeRecords<T extends { updatedAt: number }>(mine: Record<string, T>, theirs: Record<string, T>): Record<string, T> {
  const out: Record<string, T> = {};
  for (const id of new Set([...Object.keys(mine), ...Object.keys(theirs)])) out[id] = newer(mine[id], theirs[id])!;
  return out;
}

/** Both arrangements in one: for each folder and book, the later change; on a tie, `mine`. */
export function mergeShelves(mine: Shelves, theirs: Shelves): Shelves {
  return { folders: mergeRecords(mine.folders, theirs.folders), books: mergeRecords(mine.books, theirs.books) };
}

/** Without the entries of books that are not in the library any more. */
export function pruneShelves(shelves: Shelves, bookIds: ReadonlySet<string>): Shelves {
  return {
    folders: shelves.folders,
    books: Object.fromEntries(Object.entries(shelves.books).filter(([id]) => bookIds.has(id))),
  };
}

/** The same arrangement as text whatever the order of keys: to tell whether two are equal. */
export function canonical(shelves: Shelves): string {
  const sorted = <T>(record: Record<string, T>) =>
    Object.keys(record)
      .sort()
      .map((key) => [key, record[key]]);
  return JSON.stringify({ folders: sorted(shelves.folders), books: sorted(shelves.books) });
}

/** A file read from elsewhere, as shelves; anything malformed is left out. */
export function parseShelves(value: unknown): Shelves {
  const out = emptyShelves();
  if (!value || typeof value !== 'object') return out;
  const { folders, books } = value as Partial<Record<keyof Shelves, unknown>>;
  if (folders && typeof folders === 'object') {
    for (const [id, folder] of Object.entries(folders as Record<string, Partial<Folder>>)) {
      if (typeof folder?.name !== 'string' || typeof folder.updatedAt !== 'number') continue;
      out.folders[id] = { id, name: folder.name, updatedAt: folder.updatedAt, ...(folder.deleted ? { deleted: true } : {}) };
    }
  }
  if (books && typeof books === 'object') {
    for (const [id, book] of Object.entries(books as Record<string, Partial<Shelving>>)) {
      if (typeof book?.updatedAt !== 'number') continue;
      out.books[id] = {
        updatedAt: book.updatedAt,
        ...(typeof book.folder === 'string' ? { folder: book.folder } : {}),
        ...(book.reading ? { reading: true } : {}),
      };
    }
  }
  return out;
}

/** The folders there are, by name. */
export function liveFolders(shelves: Shelves, locale: string): Folder[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  return Object.values(shelves.folders)
    .filter((folder) => !folder.deleted)
    .sort((a, b) => collator.compare(a.name, b.name));
}

/** The folder a book is in, if it still exists. */
export function folderOf(shelves: Shelves, bookId: string): string | undefined {
  const folder = shelves.books[bookId]?.folder;
  return folder && shelves.folders[folder] && !shelves.folders[folder].deleted ? folder : undefined;
}

export function isReading(shelves: Shelves, bookId: string): boolean {
  return !!shelves.books[bookId]?.reading;
}

/* ---------- Sorting ---------- */

export const SORT_KEYS = ['added', 'title', 'author', 'size', 'format'] as const;
export type SortKey = (typeof SORT_KEYS)[number];

export interface Sort {
  key: SortKey;
  /** Reversed: Z to A, largest first, oldest first. */
  reversed: boolean;
}

/** The kind of file, as people call it: "EPUB", "FB2.ZIP". */
export function formatOf(fileName: string): string {
  const match = /\.(fb2\.zip|[a-z0-9]{1,5})$/i.exec(fileName);
  return match?.[1]?.toUpperCase() ?? '';
}

/**
 * What an author is sorted by: the surname, "Франко Іван" for "Іван Франко", the way
 * libraries file them. Of several authors (the library lists them with commas) the first.
 */
export function authorKey(author: string): string {
  const first = author.split(/[,;&]/)[0]?.trim() ?? '';
  if (!first) return '';
  const words = first.split(/\s+/);
  const surname = words.pop()!;
  return [surname, ...words].join(' ');
}

/**
 * The books in the chosen order. Each order has the way people expect it first:
 * newest added, A to Z, smallest first; `reversed` turns it round. Books without
 * an author go last either way; equal ones keep to the title.
 */
export function sortBooks(books: readonly BookRecord[], sort: Sort, locale: string): BookRecord[] {
  const collator = new Intl.Collator(locale, { numeric: true, sensitivity: 'base' });
  const byTitle = (a: BookRecord, b: BookRecord) => collator.compare(a.title, b.title);
  const compare = (a: BookRecord, b: BookRecord): number => {
    switch (sort.key) {
      case 'added':
        return b.addedAt - a.addedAt;
      case 'title':
        return byTitle(a, b);
      case 'author':
        return collator.compare(authorKey(a.author), authorKey(b.author)) || byTitle(a, b);
      case 'size':
        return a.size - b.size || byTitle(a, b);
      case 'format':
        return collator.compare(formatOf(a.fileName), formatOf(b.fileName)) || byTitle(a, b);
    }
  };
  const direction = sort.reversed ? -1 : 1;
  return [...books].sort((a, b) => {
    if (sort.key === 'author' && !a.author !== !b.author) return a.author ? -1 : 1;
    return direction * compare(a, b);
  });
}

/** "820 КБ", "4,2 МБ" in the reader's language. */
export function formatSize(bytes: number, locale: string): string {
  const [value, unit] =
    bytes >= 1024 * 1024 ? [bytes / (1024 * 1024), 'megabyte'] : [Math.max(1, Math.round(bytes / 1024)), 'kilobyte'];
  return new Intl.NumberFormat(locale, {
    style: 'unit',
    unit,
    unitDisplay: 'short',
    maximumFractionDigits: value < 10 ? 1 : 0,
  }).format(value);
}
