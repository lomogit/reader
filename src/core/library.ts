import { createStore, del, entries, get, set, values } from 'idb-keyval';
import { makeBook } from 'foliate-js/view.js';
import { bookIdOf } from './bookId';
import { authorOf, titleOf } from './metadata';
import type { BookRecord, ReadingPosition } from './types';

// One IndexedDB database per kind of record: the files are large and read one
// at a time, the records and positions are small and read all at once.
const records = createStore('reader-books', 'books');
const files = createStore('reader-files', 'files');
const positions = createStore('reader-positions', 'positions');
// Books deleted here that sync has not yet told the other devices about: id → deletedAt.
const tombstones = createStore('reader-deleted', 'deleted');

const DEVICE_KEY = 'reader.deviceId';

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
export async function addBook(file: File): Promise<BookRecord> {
  const id = await bookIdOf(file);
  const existing = await get<BookRecord>(id, records);
  if (existing) return existing;
  await del(id, tombstones);

  const book = await makeBook(file);
  const cover = (await book.getCover?.()) ?? undefined;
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
