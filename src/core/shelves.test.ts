import { describe, expect, it } from 'vitest';
import {
  authorKey,
  canonical,
  folderOf,
  formatOf,
  formatSize,
  liveFolders,
  mergeShelves,
  parseShelves,
  pruneShelves,
  sortBooks,
  type Shelves,
} from './shelves';
import type { BookRecord } from './types';

function book(id: string, title: string, author: string, fileName: string, size: number, addedAt: number): BookRecord {
  return { id, title, author, fileName, size, addedAt };
}

const books = [
  book('a', 'Захар Беркут', 'Іван Франко', 'berkut.fb2', 300_000, 3),
  book('b', 'Лісова пісня', 'Леся Українка', 'pisnia.epub', 120_000, 1),
  book('c', 'Без автора', '', 'notes.txt', 5_000, 2),
  book('d', 'Боян', 'Іван Багряний, Інший Автор', 'boyan.fb2.zip', 900_000, 4),
];
const ids = (list: BookRecord[]) => list.map((b) => b.id).join('');

describe('sortBooks', () => {
  it('puts the newest added first', () => {
    expect(ids(sortBooks(books, { key: 'added', reversed: false }, 'uk'))).toBe('dacb');
  });

  it('sorts titles the way the language does', () => {
    expect(ids(sortBooks(books, { key: 'title', reversed: false }, 'uk'))).toBe('cdab');
    expect(ids(sortBooks(books, { key: 'title', reversed: true }, 'uk'))).toBe('badc');
  });

  it('sorts authors by surname and leaves books without one last', () => {
    expect(ids(sortBooks(books, { key: 'author', reversed: false }, 'uk'))).toBe('dbac');
    expect(ids(sortBooks(books, { key: 'author', reversed: true }, 'uk'))).toBe('abdc');
  });

  it('sorts by size and by kind of file', () => {
    expect(ids(sortBooks(books, { key: 'size', reversed: false }, 'uk'))).toBe('cbad');
    expect(ids(sortBooks(books, { key: 'format', reversed: false }, 'uk'))).toBe('badc');
  });
});

describe('book details', () => {
  it('names the kind of file', () => {
    expect(formatOf('a.epub')).toBe('EPUB');
    expect(formatOf('a.fb2.zip')).toBe('FB2.ZIP');
    expect(formatOf('a')).toBe('');
  });

  it('files an author under the surname', () => {
    expect(authorKey('Іван Франко')).toBe('Франко Іван');
    expect(authorKey('Макс Кідрук, Інший')).toBe('Кідрук Макс');
    expect(authorKey('')).toBe('');
  });

  it('writes sizes in kilobytes and megabytes', () => {
    expect(formatSize(5_000, 'en')).toBe('5 kB');
    expect(formatSize(4.25 * 1024 * 1024, 'en')).toBe('4.3 MB');
    expect(formatSize(40 * 1024 * 1024, 'en')).toBe('40 MB');
  });
});

describe('shelves', () => {
  const mine: Shelves = {
    folders: { f1: { id: 'f1', name: 'Класика', updatedAt: 5 }, f2: { id: 'f2', name: 'Старе', updatedAt: 9, deleted: true } },
    books: { a: { folder: 'f1', updatedAt: 5 }, b: { reading: true, updatedAt: 2 }, c: { folder: 'f2', updatedAt: 1 } },
  };
  const theirs: Shelves = {
    folders: { f1: { id: 'f1', name: 'Класика UA', updatedAt: 7 }, f2: { id: 'f2', name: 'Старе', updatedAt: 3 } },
    books: { a: { updatedAt: 4 }, b: { updatedAt: 6 }, x: { reading: true, updatedAt: 1 } },
  };

  it('keeps the later change of each folder and book', () => {
    const merged = mergeShelves(mine, theirs);
    expect(merged.folders.f1?.name).toBe('Класика UA');
    expect(merged.folders.f2?.deleted).toBe(true);
    expect(merged.books.a).toEqual({ folder: 'f1', updatedAt: 5 });
    expect(merged.books.b).toEqual({ updatedAt: 6 });
    expect(merged.books.x?.reading).toBe(true);
    // The same result whichever side merges.
    expect(canonical(mergeShelves(theirs, mine))).toBe(canonical(merged));
  });

  it('forgets books that are gone and treats a deleted folder as none', () => {
    const pruned = pruneShelves(mine, new Set(['a', 'c']));
    expect(Object.keys(pruned.books)).toEqual(['a', 'c']);
    expect(folderOf(mine, 'a')).toBe('f1');
    expect(folderOf(mine, 'c')).toBeUndefined();
    expect(liveFolders(mine, 'uk').map((f) => f.name)).toEqual(['Класика']);
  });

  it('reads only well-formed entries from a file', () => {
    const parsed = parseShelves({
      folders: { f1: { name: 'A', updatedAt: 1 }, bad: { name: 3 } },
      books: { a: { folder: 'f1', reading: true, updatedAt: 2 }, bad: {} },
    });
    expect(parsed).toEqual({ folders: { f1: { id: 'f1', name: 'A', updatedAt: 1 } }, books: { a: { folder: 'f1', reading: true, updatedAt: 2 } } });
    expect(parseShelves(null)).toEqual({ folders: {}, books: {} });
  });
});
