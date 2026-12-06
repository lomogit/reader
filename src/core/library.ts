import { createStore, del, entries, get, set, values } from 'idb-keyval';
import { openBook } from './openBook';
import { recognizeBook } from './bookFormat';
import { bookIdOf } from './bookId';
import { coverOf, isImage } from './cover';
import { authorOf, titleOf } from './metadata';
import { forgetPageCounts } from './pages';
import type { BookRecord, ReadingPosition } from './types';

// One IndexedDB database per kind of record: the files are large and read one
// at a time, the records and positions are small and read all at once.
const records = createStore('reader-books', 'books');
const files = createStore('reader-files', 'files');
const positions = createStore('reader-positions', 'positions');
// Books deleted here that sync has not yet told the other devices about: id → deletedAt.
const tombstones = createStore('reader-deleted', 'deleted');

const DEVICE_KEY = 'reader.deviceId';
/** Bumped when covers are found in a new way, so books added before get theirs too. */
const COVERS_KEY = 'reader.coversChecked';
const COVERS_VERSION = '1';

/** A random id for this installation, made once. */
export function deviceId(): string {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}

export async function listBooks(): Promise<BookRecord[]> {
  const all = await values<BookRecord>(records);
  return all.sort((a, b) => b.addedAt - a.addedAt);
}

export async function listPositions(): Promise<Record<string, ReadingPosition>> {
  const books = await listBooks();
  const entries = await Promise.all(
    books.map(async (book) => [book.id, await get<ReadingPosition>(book.id, positions)] as const),
  );
  return Object.fromEntries(entries.filter((entry): entry is [string, ReadingPosition] => !!entry[1]));
}

/**
 * Adds a file to the library. Throws if foliate cannot read it; a file that is
 * already there (same bytes) keeps its record and position.
 */
export async function addBook(picked: File): Promise<BookRecord> {
  const file = await recognizeBook(picked);
  const id = await bookIdOf(file);
  const existing = await get<BookRecord>(id, records);
  if (existing) return existing;
  await del(id, tombstones);

  const book = await openBook(file);
  const cover = await coverOf(book);
  const record: BookRecord = {
    id,
    title: titleOf(book, file.name),
    author: authorOf(book),
    fileName: file.name,
    size: file.size,
    addedAt: Date.now(),
    ...(cover ? { cover } : {}),
  };
  await set(id, file, files);
  await set(id, record, records);
  return record;
}

/**
 * Deletes a book here. `remember` leaves a tombstone so sync deletes it on the
 * other devices too; sync itself passes false when the deletion came from elsewhere.
 */
export async function removeBook(id: string, { remember = true } = {}): Promise<void> {
  forgetPageCounts(id);
  await Promise.all([
    del(id, records),
    del(id, files),
    del(id, positions),
    remember ? set(id, Date.now(), tombstones) : undefined,
  ]);
}

export async function listTombstones(): Promise<Record<string, number>> {
  return Object.fromEntries(await entries<string, number>(tombstones));
}

export function clearTombstone(id: string): Promise<void> {
  return del(id, tombstones);
}

export function getBookFile(id: string): Promise<File | undefined> {
  return get<File>(id, files);
}

export function getPosition(id: string): Promise<ReadingPosition | undefined> {
  return get<ReadingPosition>(id, positions);
}

export function savePosition(id: string, position: ReadingPosition): Promise<void> {
  return set(id, position, positions);
}

let coversRefresh: Promise<boolean> | undefined;

/**
 * Looks again for the covers of books added before covers were also found on
 * the cover page, once per way of finding them. Resolves true when a card changed.
 */
export function refreshCovers(): Promise<boolean> {
  coversRefresh ??= (async () => {
    if (localStorage.getItem(COVERS_KEY) === COVERS_VERSION) return false;
    let changed = false;
    for (const record of await listBooks()) {
      if (isImage(record.cover)) continue;
      const file = await getBookFile(record.id);
      if (!file) continue;
      let cover: Blob | null = null;
      try {
        cover = await coverOf(await openBook(file));
      } catch (error) {
        console.warn('Book not read for its cover', record.fileName, error);
      }
      if (!cover && !record.cover) continue;
      // Read again: the book may have been deleted meanwhile.
      const current = await get<BookRecord>(record.id, records);
      if (!current) continue;
      const { cover: _old, ...rest } = current;
      // A "cover" that was not a picture is dropped, so the card shows the letter instead.
      await set(record.id, cover ? { ...rest, cover } : rest, records);
      changed = true;
    }
    localStorage.setItem(COVERS_KEY, COVERS_VERSION);
    return changed;
  })();
  return coversRefresh;
}
