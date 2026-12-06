import { beforeEach, describe, expect, it } from 'vitest';
import { bookIdOf } from '../core/bookId';
import { emptyShelves, mergeShelves, type Shelves } from '../core/shelves';
import type { BookRecord, ReadingPosition } from '../core/types';
import { readRemotePosition, syncLibrary, type LocalLibrary, type SyncState } from './engine';
import { NotFoundError, type RemoteFile, type SyncProvider } from './SyncProvider';

/** A remote store in memory, counting reads so tests can see what was fetched. */
class MemoryProvider implements SyncProvider {
  readonly id = 'memory';
  files = new Map<string, { data: Blob; revision: number }>();
  reads: string[] = [];
  #counter = 0;

  isAvailable() {
    return true;
  }
  async connect() {}
  async restore() {
    return 'connected' as const;
  }
  async disconnect() {}
  isConnected() {
    return true;
  }
  async list(prefix: string): Promise<RemoteFile[]> {
    return [...this.files]
      .filter(([path]) => path.startsWith(prefix))
      .map(([path, file]) => ({ path, revision: String(file.revision), size: file.data.size }));
  }
  async read(path: string): Promise<Blob> {
    this.reads.push(path);
    const file = this.files.get(path);
    if (!file) throw new NotFoundError(path);
    return file.data;
  }
  async write(path: string, data: Blob) {
    this.files.set(path, { data, revision: ++this.#counter });
  }
  async remove(path: string) {
    this.files.delete(path);
  }
}

/** One device's library in memory. */
class Device implements LocalLibrary {
  books = new Map<string, { record: BookRecord; file: Blob }>();
  positions = new Map<string, ReadingPosition>();
  tombstones = new Map<string, number>();
  shelves: Shelves = emptyShelves();
  state: SyncState = { positions: {} };

  constructor(
    readonly name: string,
    readonly clock: { now: number },
  ) {}

  // What the user does on this device.
  async add(fileName: string, content: string): Promise<string> {
    return (await this.importBook(new File([content], fileName))).id;
  }
  read(id: string, cfi: string) {
    this.positions.set(id, { cfi, fraction: 0.5, updatedAt: ++this.clock.now, deviceId: this.name });
  }
  delete(id: string) {
    this.books.delete(id);
    this.positions.delete(id);
    delete this.shelves.books[id];
    this.tombstones.set(id, ++this.clock.now);
  }
  sync(provider: SyncProvider) {
    return syncLibrary(provider, this, this.state);
  }

  // LocalLibrary.
  async listBooks() {
    return [...this.books.values()].map((book) => book.record);
  }
  async getBookFile(id: string) {
    return this.books.get(id)?.file;
  }
  async importBook(file: File) {
    const id = await bookIdOf(file);
    const record: BookRecord = {
      id,
      title: file.name,
      author: '',
      fileName: file.name,
      size: file.size,
      addedAt: ++this.clock.now,
    };
    this.books.set(id, { record, file });
    this.tombstones.delete(id);
    return record;
  }
  async removeBook(id: string) {
    this.books.delete(id);
    this.positions.delete(id);
    delete this.shelves.books[id];
  }
  async listPositions() {
    return Object.fromEntries(this.positions);
  }
  async savePosition(id: string, position: ReadingPosition) {
    this.positions.set(id, position);
  }
  async listTombstones() {
    return Object.fromEntries(this.tombstones);
  }
  async clearTombstone(id: string) {
    this.tombstones.delete(id);
  }
  async getShelves() {
    return structuredClone(this.shelves);
  }
  async saveShelves(shelves: Shelves) {
    const merged = mergeShelves(this.shelves, shelves);
    this.shelves = { folders: merged.folders, books: Object.fromEntries(Object.entries(merged.books).filter(([id]) => this.books.has(id))) };
  }
}

describe('syncLibrary', () => {
  let remote: MemoryProvider;
  let pc: Device;
  let phone: Device;

  beforeEach(() => {
    const clock = { now: 1000 };
    remote = new MemoryProvider();
    pc = new Device('pc', clock);
    phone = new Device('phone', clock);
  });

  it('carries a book and its position from one device to the other', async () => {
    const id = await pc.add('Кобзар.epub', 'текст книги');
    pc.read(id, 'cfi-pc');
    expect(await pc.sync(remote)).toMatchObject({ uploaded: 1, positionsPushed: 1 });

    expect(await phone.sync(remote)).toMatchObject({ downloaded: 1, positionsPulled: 1 });
    expect(phone.books.get(id)?.record.fileName).toBe('Кобзар.epub');
    expect(await phone.books.get(id)?.file.text()).toBe('текст книги');
    expect(phone.positions.get(id)?.cfi).toBe('cfi-pc');
  });

  it('keeps the later position on both sides', async () => {
    const id = await pc.add('book.epub', 'x');
    pc.read(id, 'cfi-1');
    await pc.sync(remote);
    await phone.sync(remote);

    phone.read(id, 'cfi-phone');
    await phone.sync(remote);
    await pc.sync(remote);
    expect(pc.positions.get(id)?.cfi).toBe('cfi-phone');

    pc.read(id, 'cfi-pc');
    await pc.sync(remote);
    expect((await readRemotePosition(remote, id))?.cfi).toBe('cfi-pc');
    await phone.sync(remote);
    expect(phone.positions.get(id)?.cfi).toBe('cfi-pc');
  });

  it('does not replace a newer local position with an older remote one', async () => {
    const id = await pc.add('book.epub', 'x');
    await pc.sync(remote);
    await phone.sync(remote);

    phone.read(id, 'older');
    pc.read(id, 'newer');
    await phone.sync(remote); // the phone's older position reaches the remote first
    await pc.sync(remote);
    expect(pc.positions.get(id)?.cfi).toBe('newer');
    expect((await readRemotePosition(remote, id))?.cfi).toBe('newer');
  });

  it('carries folders and "reading now" both ways, the later change winning', async () => {
    const a = await pc.add('a.epub', 'a');
    const b = await pc.add('b.epub', 'b');
    pc.shelves = {
      folders: { f: { id: 'f', name: 'Класика', updatedAt: ++pc.clock.now } },
      books: { [a]: { folder: 'f', updatedAt: pc.clock.now }, [b]: { reading: true, updatedAt: pc.clock.now } },
    };
    await pc.sync(remote);
    expect((await phone.sync(remote)).shelvesPulled).toBe(true);
    expect(phone.shelves).toEqual(pc.shelves);

    // The phone takes the book out of "reading now"; the PC renames the folder.
    phone.shelves.books[b] = { updatedAt: ++phone.clock.now };
    pc.shelves.folders.f = { id: 'f', name: 'Улюблене', updatedAt: ++pc.clock.now };
    await phone.sync(remote);
    await pc.sync(remote);
    await phone.sync(remote);
    expect(pc.shelves.books[b]?.reading).toBeUndefined();
    expect(phone.shelves.folders.f?.name).toBe('Улюблене');
    expect(phone.shelves).toEqual(pc.shelves);
  });

  it('forgets the arrangement of a deleted book', async () => {
    const a = await pc.add('a.epub', 'a');
    pc.shelves.books[a] = { reading: true, updatedAt: ++pc.clock.now };
    await pc.sync(remote);
    await phone.sync(remote);
    phone.delete(a);
    await phone.sync(remote);
    await pc.sync(remote);
    expect(pc.shelves.books[a]).toBeUndefined();
    expect(JSON.parse(await remote.files.get('shelves.json')!.data.text()).books).toEqual({});
  });

  it('reads nothing on a sync with no changes', async () => {
    const id = await pc.add('book.epub', 'x');
    pc.read(id, 'cfi');
    await pc.sync(remote);
    await pc.sync(remote); // learns the revision of its own write
    remote.reads = [];
    expect(await pc.sync(remote)).toEqual({ uploaded: 0, downloaded: 0, removed: 0, positionsPulled: 0, positionsPushed: 0, shelvesPulled: false });
    expect(remote.reads).toEqual([]);
  });

  it('removes a book deleted on another device', async () => {
    const id = await pc.add('book.epub', 'x');
    pc.read(id, 'cfi');
    await pc.sync(remote);
    await phone.sync(remote);

    phone.delete(id);
    await phone.sync(remote);
    expect([...remote.files.keys()]).toEqual([`deleted/${id}.json`]);

    expect(await pc.sync(remote)).toMatchObject({ removed: 1, uploaded: 0 });
    expect(pc.books.has(id)).toBe(false);
    expect(pc.positions.has(id)).toBe(false);
  });

  it('keeps a book added again after it was deleted', async () => {
    const id = await pc.add('book.epub', 'x');
    await pc.sync(remote);
    await phone.sync(remote);
    phone.delete(id);
    await phone.sync(remote);
    await pc.sync(remote);

    await pc.add('book.epub', 'x');
    expect(await pc.sync(remote)).toMatchObject({ uploaded: 1 });
    expect(remote.files.has(`deleted/${id}.json`)).toBe(false);
    expect(await phone.sync(remote)).toMatchObject({ downloaded: 1 });
  });

  it('does not delete a book another device re-added after the deletion', async () => {
    const id = await pc.add('book.epub', 'x');
    await pc.sync(remote);
    await phone.sync(remote);

    phone.delete(id); // not synced yet
    await pc.removeBook(id);
    await pc.add('book.epub', 'x'); // re-added later on the PC
    remote.files.clear();
    await pc.sync(remote);

    await phone.sync(remote);
    expect(remote.files.has(`books/${id}/record.json`)).toBe(true);
    expect(phone.books.has(id)).toBe(true);
  });
});
