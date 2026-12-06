import { createStore, del, entries, get, set, values } from 'idb-keyval';
import { openBook } from './openBook';
import { recognizeBook } from './bookFormat';
import { bookIdOf } from './bookId';
import { coverOf, isImage } from './cover';
import { authorOf, titleOf } from './metadata';
import { forgetPageCounts } from './pages';
import { mergeShelves, parseShelves, type Folder, type Shelves } from './shelves';
import type { BookRecord, ReadingPosition } from './types';

// One IndexedDB database per kind of record: the files are large and read one
// at a time, the records and positions are small and read all at once.
const records = createStore('reader-books', 'books');
const files = createStore('reader-files', 'files');
const positions = createStore('reader-positions', 'positions');
// Books deleted here that sync has not yet told the other devices about: id → deletedAt.
const tombstones = createStore('reader-deleted', 'deleted');
// Folders and the "reading now" list: one small record, kept and synced whole.
const shelvesStore = createStore('reader-shelves', 'shelves');
const SHELVES_KEY = 'shelves';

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
  await changeShelves((shelves) => {
    delete shelves.books[id];
  });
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

/* ---------- Folders and "reading now" ---------- */

export async function getShelves(): Promise<Shelves> {
  return parseShelves(await get(SHELVES_KEY, shelvesStore));
}

/** Changes are queued, so two made at once do not undo each other. */
let shelvesQueue: Promise<unknown> = Promise.resolve();

function changeShelves(change: (shelves: Shelves) => void): Promise<Shelves> {
  const next = shelvesQueue.then(async () => {
    const shelves = await getShelves();
    change(shelves);
    await set(SHELVES_KEY, shelves, shelvesStore);
    return shelves;
  });
  shelvesQueue = next.catch(() => undefined);
  return next;
}

/**
 * Takes in an arrangement from sync: merged with what is here now rather than
 * written over it, so a change made while sync was running is not lost.
 */
export async function saveShelves(incoming: Shelves): Promise<void> {
  const ids = new Set((await listBooks()).map((book) => book.id));
  await changeShelves((shelves) => {
    const merged = mergeShelves(shelves, incoming);
    shelves.folders = merged.folders;
    shelves.books = Object.fromEntries(Object.entries(merged.books).filter(([id]) => ids.has(id)));
  });
}

export async function setReading(bookId: string, reading: boolean): Promise<void> {
  await changeShelves((shelves) => {
    const { reading: _was, ...rest } = shelves.books[bookId] ?? {};
    shelves.books[bookId] = { ...rest, ...(reading ? { reading: true } : {}), updatedAt: Date.now() };
  });
}

/** Puts books into a folder, or out of any with `folderId` undefined. */
export async function moveToFolder(bookIds: readonly string[], folderId: string | undefined): Promise<void> {
  await changeShelves((shelves) => {
    for (const id of bookIds) {
      const { folder: _was, ...rest } = shelves.books[id] ?? {};
      shelves.books[id] = { ...rest, ...(folderId ? { folder: folderId } : {}), updatedAt: Date.now() };
    }
  });
}

export async function createFolder(name: string): Promise<Folder> {
  const folder: Folder = { id: crypto.randomUUID(), name: name.trim(), updatedAt: Date.now() };
  await changeShelves((shelves) => {
    shelves.folders[folder.id] = folder;
  });
  return folder;
}

export async function renameFolder(id: string, name: string): Promise<void> {
  await changeShelves((shelves) => {
    const folder = shelves.folders[id];
    if (folder) shelves.folders[id] = { ...folder, name: name.trim(), updatedAt: Date.now() };
  });
}

/** Deletes a folder; its books stay in the library, outside any folder. */
export async function deleteFolder(id: string): Promise<void> {
  await changeShelves((shelves) => {
    const folder = shelves.folders[id];
    if (!folder) return;
    const now = Date.now();
    shelves.folders[id] = { id, name: folder.name, updatedAt: now, deleted: true };
    for (const [bookId, shelving] of Object.entries(shelves.books)) {
      if (shelving.folder !== id) continue;
      const { folder: _was, ...rest } = shelving;
      shelves.books[bookId] = { ...rest, updatedAt: now };
    }
  });
}
