import { describe, expect, it, vi } from 'vitest';
import { FolderProvider } from './folder';

vi.mock('idb-keyval', () => ({ createStore: vi.fn(), get: vi.fn(), set: vi.fn(), del: vi.fn() }));

type Tree = { [name: string]: Tree | string };

const missing = () => new DOMException('No such entry', 'NotFoundError');

const fileHandle = (text: string) => ({
  kind: 'file',
  getFile: async () => new File([text], 'file', { lastModified: 1 }),
});

/** Just enough of a directory handle for listing. */
function dirHandle(tree: Tree): FileSystemDirectoryHandle {
  const handle = (entry: Tree | string) => (typeof entry === 'string' ? fileHandle(entry) : dirHandle(entry));
  return {
    kind: 'directory',
    getDirectoryHandle: async (name: string) => {
      const entry = tree[name];
      if (entry === undefined || typeof entry === 'string') throw missing();
      return dirHandle(entry);
    },
    getFileHandle: async (name: string) => {
      const entry = tree[name];
      if (typeof entry !== 'string') throw missing();
      return fileHandle(entry);
    },
    async *entries() {
      for (const [name, entry] of Object.entries(tree)) yield [name, handle(entry)];
    },
  } as unknown as FileSystemDirectoryHandle;
}

async function listed(root: FileSystemDirectoryHandle): Promise<string[]> {
  const provider = new FolderProvider();
  await provider.attach(root);
  return (await provider.list('')).map((file) => file.path).sort();
}

describe('listing a sync folder', () => {
  it('finds the arrangement next to the folders, and nothing of the user’s own', async () => {
    const root = dirHandle({ positions: { 'a.json': '{}' }, 'shelves.json': '{}', 'notes.txt': 'mine', Photos: { 'x.jpg': '' } });
    expect(await listed(root)).toEqual(['positions/a.json', 'shelves.json']);
  });

  it('works before anything has been written', async () => {
    expect(await listed(dirHandle({}))).toEqual([]);
  });

  it('fails rather than leave out an arrangement it cannot read', async () => {
    const root = dirHandle({});
    root.getFileHandle = async () => {
      throw new DOMException('Busy', 'NoModificationAllowedError');
    };
    await expect(listed(root)).rejects.toThrow('Busy');
  });
});
