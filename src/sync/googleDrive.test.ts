import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccessToken, TokenSource } from './googleAuth';
import { GoogleDriveProvider } from './googleDrive';
import { AuthRequiredError } from './SyncProvider';

/** A token source like the Android app's (silent: true) or the website's (silent: false). */
function source({ silent }: { silent: boolean }) {
  let issued = 0;
  const forgotten: string[] = [];
  const auth: TokenSource = {
    isAvailable: () => true,
    prepare: () => {},
    token: async (interactive) => {
      if (!interactive && !silent) throw new AuthRequiredError('google-session');
      return { value: `token-${++issued}`, expiresAt: Date.now() + 3_000_000 } satisfies AccessToken;
    },
    forget: async (token) => {
      forgotten.push(token);
    },
    revoke: async () => {},
  };
  return { auth, forgotten, issued: () => issued };
}

const emptyList = () => new Response(JSON.stringify({ files: [] }), { status: 200 });

beforeEach(() => {
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('GoogleDriveProvider sign-in', () => {
  it('in the app, picks up an earlier connection without asking', async () => {
    localStorage.setItem('reader.sync.gdrive.on', '1');
    const { auth } = source({ silent: true });
    const drive = new GoogleDriveProvider(auth);
    expect(await drive.restore()).toBe('connected');
  });

  it('on the website, waits for a click once the token has run out', async () => {
    localStorage.setItem('reader.sync.gdrive.on', '1');
    const { auth } = source({ silent: false });
    expect(await new GoogleDriveProvider(auth).restore()).toBe('needs-auth');
  });

  it('remembers the connection of earlier versions', async () => {
    localStorage.setItem('reader.sync.gdrive.connected', '1');
    const { auth } = source({ silent: true });
    expect(await new GoogleDriveProvider(auth).restore()).toBe('connected');
  });

  it('gets a new token quietly when Google refuses the old one', async () => {
    const { auth, forgotten, issued } = source({ silent: true });
    const drive = new GoogleDriveProvider(auth);
    await drive.connect();
    const seen: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const authorization = new Headers(init.headers).get('Authorization') ?? '';
      seen.push(authorization);
      return authorization === 'Bearer token-1' ? new Response('', { status: 401 }) : emptyList();
    });
    expect(await drive.list('')).toEqual([]);
    expect(seen).toEqual(['Bearer token-1', 'Bearer token-2']);
    expect(forgotten).toEqual(['token-1']);
    expect(issued()).toBe(2);
  });

  it('asks the user again when a quiet try cannot help', async () => {
    const { auth } = source({ silent: false });
    const drive = new GoogleDriveProvider(auth);
    await drive.connect();
    vi.stubGlobal('fetch', async () => new Response('', { status: 401 }));
    await expect(drive.list('')).rejects.toBeInstanceOf(AuthRequiredError);
  });

  it('does not sign in by itself after disconnecting', async () => {
    const { auth, issued } = source({ silent: true });
    const drive = new GoogleDriveProvider(auth);
    await drive.connect();
    await drive.disconnect();
    expect(await drive.restore()).toBe('disconnected');
    await expect(drive.list('')).rejects.toBeInstanceOf(AuthRequiredError);
    expect(issued()).toBe(1);
  });
});
