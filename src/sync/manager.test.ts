import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessToken, TokenSource } from './googleAuth';
import { AuthRequiredError } from './SyncProvider';

const HOUR = 3_600_000;

/** Tokens like the Android app's (silent: true) or the website's (silent: false). */
const auth = vi.hoisted(() => ({ silent: true, issued: 0 }));

vi.mock('./googleAuth', () => ({
  defaultTokenSource: (): TokenSource => ({
    isAvailable: () => true,
    prepare: () => {},
    token: async (interactive) => {
      if (!interactive && !auth.silent) throw new AuthRequiredError('google-session');
      auth.issued++;
      return { value: `token-${auth.issued}`, expiresAt: Date.now() + HOUR - 60_000 } satisfies AccessToken;
    },
    forget: async () => {},
    revoke: async () => {},
  }),
}));

const syncLibrary = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock('./engine', () => ({
  syncLibrary,
  readRemotePosition: vi.fn(),
  writeRemotePosition: vi.fn(),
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
  auth.issued = 0;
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

  it('on the website, waits for a click', async () => {
    auth.silent = false;
    const manager = await started();
    expect(syncLibrary).not.toHaveBeenCalled();
  });
});
