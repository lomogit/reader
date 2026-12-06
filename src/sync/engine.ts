import { newerPosition } from '../core/position';
import { canonical, isEmpty, mergeShelves, parseShelves, pruneShelves, type Shelves } from '../core/shelves';
import type { BookRecord, ReadingPosition } from '../core/types';
import { NotFoundError, type RemoteFile, type SyncProvider } from './SyncProvider';

/** What the engine needs from the library on this device. */
export interface LocalLibrary {
  listBooks(): Promise<BookRecord[]>;
  getBookFile(id: string): Promise<Blob | undefined>;
  /** Adds a file that came from another device. */
  importBook(file: File): Promise<BookRecord>;
  /** Removes a book because another device deleted it: no tombstone of its own. */
  removeBook(id: string): Promise<void>;
  listPositions(): Promise<Record<string, ReadingPosition>>;
  savePosition(id: string, position: ReadingPosition): Promise<void>;
  /** Books the user deleted here that the remote has not been told about: id → deletedAt. */
  listTombstones(): Promise<Record<string, number>>;
  clearTombstone(id: string): Promise<void>;
  /** Folders and the "reading now" list. */
  getShelves(): Promise<Shelves>;
  /** Takes in the merged arrangement (merging it again with any change made meanwhile). */
  saveShelves(shelves: Shelves): Promise<void>;
}

/** What this device last knew about each remote position, so unchanged ones are not read again. */
export interface SyncState {
  positions: Record<string, { revision: string; updatedAt: number }>;
  /** The remote arrangement as last seen: its revision, and its content in canonical form. */
  shelves?: { revision: string; content: string };
}

export interface SyncResult {
  uploaded: number;
  downloaded: number;
  removed: number;
  positionsPulled: number;
  positionsPushed: number;
  /** Whether folders or "reading now" changed here because of another device. */
  shelvesPulled: boolean;
}

type RemoteRecord = Omit<BookRecord, 'cover'>;

const RECORD = 'record.json';
const SHELVES = 'shelves.json';

export const remotePaths = {
  bookDir: (id: string) => `books/${id}/`,
  bookFile: (id: string, fileName: string) => `books/${id}/${safeName(fileName)}`,
  record: (id: string) => `books/${id}/${RECORD}`,
  position: (id: string) => `positions/${id}.json`,
  tombstone: (id: string) => `deleted/${id}.json`,
  shelves: SHELVES,
};

/** A file name that is valid on every file system and never collides with the record. */
function safeName(fileName: string): string {
  const clean = fileName.replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').trim() || 'book';
  return clean === RECORD ? `book-${clean}` : clean;
}

interface RemoteIndex {
  books: Map<string, { record?: RemoteFile; file?: RemoteFile; all: RemoteFile[] }>;
  positions: Map<string, RemoteFile>;
  tombstones: Map<string, RemoteFile>;
  shelves?: RemoteFile;
}

function indexRemote(files: RemoteFile[]): RemoteIndex {
  const index: RemoteIndex = { books: new Map(), positions: new Map(), tombstones: new Map() };
  for (const file of files) {
    if (file.path === SHELVES) {
      index.shelves = file;
      continue;
    }
    const book = /^books\/([^/]+)\/(.+)$/.exec(file.path);
    if (book?.[1] && book[2]) {
      const entry = index.books.get(book[1]) ?? { all: [] };
      entry.all.push(file);
      if (book[2] === RECORD) entry.record = file;
      else entry.file = file;
      index.books.set(book[1], entry);
      continue;
    }
    const position = /^positions\/([^/]+)\.json$/.exec(file.path);
    if (position?.[1]) {
      index.positions.set(position[1], file);
      continue;
    }
    const tombstone = /^deleted\/([^/]+)\.json$/.exec(file.path);
    if (tombstone?.[1]) index.tombstones.set(tombstone[1], file);
  }
  return index;
}

async function readJson<T>(provider: SyncProvider, path: string): Promise<T> {
  return JSON.parse(await (await provider.read(path)).text()) as T;
}

function writeJson(provider: SyncProvider, path: string, value: unknown): Promise<void> {
  return provider.write(path, new Blob([JSON.stringify(value)], { type: 'application/json' }));
}

async function removeRemoteBook(provider: SyncProvider, remote: RemoteIndex, id: string): Promise<void> {
  // The record goes first: without it the other files are not a book any more.
  const entry = remote.books.get(id);
  if (entry?.record) await provider.remove(entry.record.path);
  for (const file of entry?.all ?? []) if (file !== entry?.record) await provider.remove(file.path);
  if (remote.positions.has(id)) await provider.remove(remotePaths.position(id));
  remote.books.delete(id);
  remote.positions.delete(id);
}

/**
 * Brings this device and the remote into step: books added or deleted on either
 * side, and the latest reading position of every book. `state` is updated in place,
 * so whatever finished before an error is not repeated.
 */
export async function syncLibrary(provider: SyncProvider, local: LocalLibrary, state: SyncState): Promise<SyncResult> {
  const result: SyncResult = { uploaded: 0, downloaded: 0, removed: 0, positionsPulled: 0, positionsPushed: 0, shelvesPulled: false };
  const remote = indexRemote(await provider.list(''));

  // 1. Books deleted here: tell the remote, unless another device added the book again since.
  const localIds = new Set((await local.listBooks()).map((book) => book.id));
  for (const [id, deletedAt] of Object.entries(await local.listTombstones())) {
    if (!localIds.has(id)) {
      const entry = remote.books.get(id);
      const record = entry?.record ? await readJson<RemoteRecord>(provider, entry.record.path) : undefined;
      if (!record || record.addedAt <= deletedAt) {
        await removeRemoteBook(provider, remote, id);
        await writeJson(provider, remotePaths.tombstone(id), { deletedAt });
        remote.tombstones.set(id, { path: remotePaths.tombstone(id), revision: '', size: 0 });
      }
    }
    delete state.positions[id];
    await local.clearTombstone(id);
  }

  // 2. Books deleted elsewhere: remove them here, unless added here again after that.
  for (const book of await local.listBooks()) {
    const tombstone = remote.tombstones.get(book.id);
    if (!tombstone) continue;
    const { deletedAt } = await readJson<{ deletedAt: number }>(provider, tombstone.path);
    if (book.addedAt > deletedAt) {
      await provider.remove(tombstone.path);
      remote.tombstones.delete(book.id);
    } else {
      await local.removeBook(book.id);
      delete state.positions[book.id];
      result.removed++;
    }
  }

  // 3. Books only here: upload the file, then the record that makes it a book.
  const books = await local.listBooks();
  for (const book of books) {
    if (remote.books.get(book.id)?.record) continue;
    const file = await local.getBookFile(book.id);
    if (!file) continue;
    await provider.write(remotePaths.bookFile(book.id, book.fileName), file);
    const { cover: _cover, ...record } = book;
    await writeJson(provider, remotePaths.record(book.id), record satisfies RemoteRecord);
    result.uploaded++;
  }

  // 4. Books only on the remote: download them.
  const have = new Set(books.map((book) => book.id));
  for (const [id, entry] of remote.books) {
    if (have.has(id) || remote.tombstones.has(id) || !entry.record || !entry.file) continue;
    try {
      const record = await readJson<RemoteRecord>(provider, entry.record.path);
      const data = await provider.read(entry.file.path);
      await local.importBook(new File([data], record.fileName, { type: data.type }));
      have.add(id);
      result.downloaded++;
    } catch (error) {
      if (error instanceof NotFoundError) continue; // Removed by another device mid-way.
      if (error instanceof Error && error.name === 'AuthRequiredError') throw error;
      console.warn(`Could not download book ${id}`, error);
    }
  }

  // 5. Positions: the later one wins on both sides.
  const localPositions = await local.listPositions();
  const ids = new Set([...Object.keys(localPositions), ...remote.positions.keys()]);
  for (const id of ids) {
    if (!have.has(id)) continue;
    const remoteFile = remote.positions.get(id);
    const mine = localPositions[id];
    const known = state.positions[id];

    if (remoteFile && remoteFile.revision !== known?.revision) {
      let theirs: ReadingPosition;
      try {
        theirs = await readJson<ReadingPosition>(provider, remoteFile.path);
      } catch (error) {
        if (error instanceof NotFoundError) continue;
        throw error;
      }
      // newerPosition keeps the local one on a tie, so anything else means the remote is newer.
      if (newerPosition(mine, theirs) !== mine) {
        await local.savePosition(id, theirs);
        state.positions[id] = { revision: remoteFile.revision, updatedAt: theirs.updatedAt };
        result.positionsPulled++;
      } else if (mine && mine.updatedAt > theirs.updatedAt) {
        await writeJson(provider, remotePaths.position(id), mine);
        state.positions[id] = { revision: '', updatedAt: mine.updatedAt };
        result.positionsPushed++;
      } else {
        state.positions[id] = { revision: remoteFile.revision, updatedAt: theirs.updatedAt };
      }
    } else if (mine && (!remoteFile || mine.updatedAt > (known?.updatedAt ?? -1))) {
      await writeJson(provider, remotePaths.position(id), mine);
      state.positions[id] = { revision: '', updatedAt: mine.updatedAt };
      result.positionsPushed++;
    }
  }

  // 6. Folders and "reading now": each entry's later change wins on both sides.
  const remoteIds = [...remote.books.keys()].filter((id) => !remote.tombstones.has(id));
  result.shelvesPulled = await syncShelves(provider, local, state, remote.shelves, new Set([...have, ...remoteIds]));

  return result;
}

async function syncShelves(
  provider: SyncProvider,
  local: LocalLibrary,
  state: SyncState,
  remoteFile: RemoteFile | undefined,
  bookIds: ReadonlySet<string>,
): Promise<boolean> {
  const mine = await local.getShelves();
  // Read the remote one only if it changed since last time: if not, this device took it in then.
  let theirs: string | undefined;
  let merged = mine;
  if (remoteFile && remoteFile.revision !== state.shelves?.revision) {
    try {
      const read = parseShelves(await readJson<unknown>(provider, remoteFile.path));
      theirs = canonical(read);
      merged = mergeShelves(mine, read);
    } catch (error) {
      if (!(error instanceof NotFoundError)) throw error;
      remoteFile = undefined;
    }
  } else if (remoteFile) {
    theirs = state.shelves?.content;
  }
  merged = pruneShelves(merged, bookIds);

  const pulled = canonical(merged) !== canonical(mine);
  if (pulled) await local.saveShelves(merged);
  const content = canonical(merged);
  if (content !== theirs && !(isEmpty(merged) && !remoteFile)) {
    await writeJson(provider, SHELVES, merged);
    state.shelves = { revision: '', content };
  } else if (remoteFile && theirs !== undefined) {
    state.shelves = { revision: remoteFile.revision, content: theirs };
  }
  return pulled;
}

/** The remote position of one book, or undefined when there is none. */
export async function readRemotePosition(provider: SyncProvider, id: string): Promise<ReadingPosition | undefined> {
  try {
    return await readJson<ReadingPosition>(provider, remotePaths.position(id));
  } catch (error) {
    if (error instanceof NotFoundError) return undefined;
    throw error;
  }
}

export function writeRemotePosition(provider: SyncProvider, id: string, position: ReadingPosition): Promise<void> {
  return writeJson(provider, remotePaths.position(id), position);
}
