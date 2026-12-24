import { createStore, del, get, set } from 'idb-keyval';
import { AuthRequiredError, NotFoundError, SyncError, type RemoteFile, type SyncProvider } from './SyncProvider';

const handles = createStore('reader-sync', 'handles');
const HANDLE_KEY = 'folder';
/** Only these top-level folders and files are ours; anything else the user keeps there is left alone. */
const ROOTS = ['books', 'positions', 'deleted'];
const ROOT_FILES = ['shelves.json'];

/**
 * Syncs through a folder on this computer that something else keeps in step
 * with the other device: Dropbox, OneDrive, Google Drive for desktop, Syncthing.
 * Needs the File System Access API (Chrome, Edge on desktop).
 */
export class FolderProvider implements SyncProvider {
  readonly id = 'folder';
  #root: FileSystemDirectoryHandle | null = null;
  #granted = false;

  isAvailable(): boolean {
    return typeof window !== 'undefined' && typeof window.showDirectoryPicker === 'function';
  }

  /** The chosen folder's name, for the settings screen. */
  folderName(): string | undefined {
    return this.#root?.name;
  }

  async connect(): Promise<void> {
    // A folder chosen in an earlier visit only needs its permission confirmed.
    if (this.#root && ((await this.#root.requestPermission?.({ mode: 'readwrite' })) ?? 'granted') === 'granted') {
      this.#granted = true;
      return;
    }
    if (!window.showDirectoryPicker) throw new SyncError('folder-unsupported');
    try {
      await this.attach(await window.showDirectoryPicker({ id: 'reader-sync', mode: 'readwrite' }));
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') throw new SyncError('cancelled');
      throw error;
    }
  }

  /** Uses a folder handle got some other way; also how tests give it one. */
  async attach(root: FileSystemDirectoryHandle): Promise<void> {
    this.#root = root;
    this.#granted = true;
    await set(HANDLE_KEY, root, handles);
  }

  async restore(): Promise<'connected' | 'needs-auth' | 'disconnected'> {
    const root = await get<FileSystemDirectoryHandle>(HANDLE_KEY, handles);
    if (!root) return 'disconnected';
    this.#root = root;
    const permission = (await root.queryPermission?.({ mode: 'readwrite' })) ?? 'granted';
    this.#granted = permission === 'granted';
    return this.#granted ? 'connected' : 'needs-auth';
  }

  async disconnect(): Promise<void> {
    this.#root = null;
    this.#granted = false;
    await del(HANDLE_KEY, handles);
  }

  isConnected(): boolean {
    return !!this.#root && this.#granted;
  }

  #requireRoot(): FileSystemDirectoryHandle {
    if (!this.#root || !this.#granted) throw new AuthRequiredError('folder-permission');
    return this.#root;
  }

  async list(prefix: string): Promise<RemoteFile[]> {
    const root = this.#requireRoot();
    const out: RemoteFile[] = [];
    for (const name of ROOTS) {
      let dir: FileSystemDirectoryHandle;
      try {
        dir = await root.getDirectoryHandle(name);
      } catch {
        continue; // Not created yet.
      }
      await walk(dir, `${name}/`, out);
    }
    for (const name of ROOT_FILES) {
      try {
        out.push(await describeFile(await root.getFileHandle(name), name));
      } catch (error) {
        // Only a missing file may be left out: one that is there but unlisted would be written over.
        if (!(error instanceof DOMException && error.name === 'NotFoundError')) throw this.#mapError(error);
      }
    }
    return out.filter((file) => file.path.startsWith(prefix));
  }

  async read(path: string): Promise<Blob> {
    try {
      const { dir, name } = await this.#parent(path, false);
      return await (await dir.getFileHandle(name)).getFile();
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') throw new NotFoundError(path);
      throw this.#mapError(error);
    }
  }

  async write(path: string, data: Blob): Promise<void> {
    try {
      const { dir, name } = await this.#parent(path, true);
      const writable = await (await dir.getFileHandle(name, { create: true })).createWritable();
      await writable.write(data);
      await writable.close();
    } catch (error) {
      throw this.#mapError(error);
    }
  }

  async remove(path: string): Promise<void> {
    try {
      const { dir, name } = await this.#parent(path, false);
      await dir.removeEntry(name);
      // A book's folder goes with its last file.
      const parts = path.split('/');
      if (parts.length === 3 && parts[0] === 'books') {
        const books = await this.#requireRoot().getDirectoryHandle('books');
        const left = await (await books.getDirectoryHandle(parts[1]!)).keys().next();
        if (left.done) await books.removeEntry(parts[1]!);
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'NotFoundError') return;
      throw this.#mapError(error);
    }
  }

  async #parent(path: string, create: boolean): Promise<{ dir: FileSystemDirectoryHandle; name: string }> {
    const parts = path.split('/');
    const name = parts.pop();
    if (!name) throw new SyncError('bad-path', path);
    let dir = this.#requireRoot();
    for (const part of parts) dir = await dir.getDirectoryHandle(part, { create });
    return { dir, name };
  }

  #mapError(error: unknown): unknown {
    if (error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'SecurityError')) {
      this.#granted = false;
      return new AuthRequiredError('folder-permission');
    }
    return error;
  }
}

async function walk(dir: FileSystemDirectoryHandle, base: string, out: RemoteFile[]): Promise<void> {
  for await (const [name, handle] of dir.entries()) {
    const path = base + name;
    if (handle.kind === 'directory') {
      await walk(handle as FileSystemDirectoryHandle, `${path}/`, out);
    } else {
      // Sync tools leave their own temporary files next to ours.
      if (name.startsWith('.') || name.endsWith('.tmp') || name.endsWith('.crswap')) continue;
      out.push(await describeFile(handle as FileSystemFileHandle, path));
    }
  }
}

async function describeFile(handle: FileSystemFileHandle, path: string): Promise<RemoteFile> {
  const file = await handle.getFile();
  return { path, revision: `${file.lastModified}:${file.size}`, size: file.size };
}
