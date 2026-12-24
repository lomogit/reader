import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessToken, TokenSource } from './googleAuth';
import { AuthRequiredError } from './SyncProvider';

const HOUR = 3_600_000;

/** Tokens like the Android app's (silent: true) or the website's (silent: false). */
const auth = vi.hoisted(() => ({ silent: true, issued: 0, online: true }));

vi.mock('./googleAuth', () => ({
  defaultTokenSource: (): TokenSource => ({
    isAvailable: () => true,
    prepare: () => {},
    token: async (interactive) => {
      // The class of the modules under test, which are loaded anew for each test.
      if (!auth.online) throw new (await import('./SyncProvider')).SyncError('google-network');
      if (!interactive && !auth.silent) throw new AuthRequiredError('google-session');
      auth.issued++;
      return { value: `token-${auth.issued}`, expiresAt: Date.now() + HOUR - 60_000 } satisfies AccessToken;
    },
    forget: async () => {},
    revoke: async () => {},
  }),
}));

const syncLibrary = vi.hoisted(() => vi.fn(async () => ({})));
const writeRemotePosition = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
vi.mock('./engine', () => ({
  syncLibrary,
  readRemotePosition: vi.fn(),
  writeRemotePosition,
}));
vi.mock('../core/library', () =>
  Object.fromEntries(
    ['listBooks', 'getBookFile', 'addBook', 'removeBook', 'listPositions', 'savePosition', 'listTombstones', 'clearTombstone', 'getShelves', 'saveShelves'].map(
      (name) => [name, vi.fn()],
    ),
  ),
);

beforeEach(() => {
  vi.resetModules();
  vi.useFakeTimers({ toFake: ['Date'] });
  syncLibrary.mockClear();
  writeRemotePosition.mockClear();
  auth.issued = 0;
  auth.online = true;
  const store = new Map<string, string>([
    ['reader.sync.provider', 'google-drive'],
    ['reader.sync.gdrive.on', '1'],
  ]);
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  const events = { addEventListener: () => {} };
  vi.stubGlobal('window', events);
  vi.stubGlobal('document', { ...events, visibilityState: 'visible' });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The manager as the app starts it, with Drive connected in an earlier visit. */
async function started() {
  const manager = await import('./manager');
  await manager.initSync();
  await manager.syncNow();
  return manager;
}

describe('sync after the app comes back', () => {
  it('in the app, renews access that ran out in the background instead of asking', async () => {
    auth.silent = true;
    const manager = await started();
    expect(syncLibrary).toHaveBeenCalledTimes(1);

    vi.setSystemTime(Date.now() + 2 * HOUR);
    await manager.syncNow();

    expect(auth.issued).toBe(2);
    expect(syncLibrary).toHaveBeenCalledTimes(2);
  });

  it('syncs a change made while a sync is running once more after it', async () => {
    auth.silent = true;
    const manager = await started();
    let finish = () => {};
    syncLibrary.mockImplementationOnce(() => new Promise((resolve) => (finish = () => resolve({}))));
    const first = manager.syncNow();
    await vi.waitFor(() => expect(syncLibrary).toHaveBeenCalledTimes(2));

    const change = manager.syncChange();
    finish();
    await Promise.all([first, change]);

    expect(syncLibrary).toHaveBeenCalledTimes(3);
  });

  it('sends page turns one at a time, skipping to the latest, before a full sync', async () => {
    auth.silent = true;
    const manager = await started();
    const page = (n: number) => ({ cfi: `page-${n}`, fraction: n / 10, updatedAt: n, deviceId: 'me' });
    let finish = () => {};
    writeRemotePosition.mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)));

    void manager.pushRemotePosition('book', page(1));
    await vi.waitFor(() => expect(writeRemotePosition).toHaveBeenCalledTimes(1));
    void manager.pushRemotePosition('book', page(2));
    void manager.pushRemotePosition('book', page(3));
    const change = manager.syncChange();
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(writeRemotePosition).toHaveBeenCalledTimes(1);
    expect(syncLibrary).toHaveBeenCalledTimes(1);

    finish();
    await change;
    expect(writeRemotePosition.mock.calls.map((call) => call[2])).toEqual([page(1), page(3)]);
    expect(syncLibrary).toHaveBeenCalledTimes(2);
  });

  it('without a network, reports that instead of asking to sign in, and recovers', async () => {
    auth.silent = true;
    const manager = await started();
    vi.setSystemTime(Date.now() + 2 * HOUR);
    auth.online = false;
    await manager.syncNow();
    expect(manager.syncSnapshot()).toMatchObject({ status: 'error', error: { code: 'google-network' } });
    expect(await manager.fetchRemotePosition('book')).toBeUndefined();

    auth.online = true;
    await manager.syncNow();
    expect(manager.syncSnapshot()).toMatchObject({ status: 'idle', error: undefined });
  });

  it('on the website, waits for a click', async () => {
    auth.silent = false;
    const manager = await started();
    expect(syncLibrary).not.toHaveBeenCalled();
  });
});
