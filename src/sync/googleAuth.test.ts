import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { type Env } from '../../server/worker';
import { DRIVE_SCOPE, ServerTokenSource } from './googleAuth';
import { GoogleDriveProvider } from './googleDrive';
import { AuthRequiredError } from './SyncProvider';

const SITE = 'https://reader.example';
const SERVER = 'https://auth.example';
const env: Env = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', ALLOWED_ORIGINS: SITE };
const HOUR = 3_600_000;

/** Google and the network, as the page and the real worker see them. */
let google: { online: boolean; granted: boolean; issued: number; scope: string };

beforeEach(() => {
  google = { online: true, granted: true, issued: 0, scope: DRIVE_SCOPE };
  vi.useFakeTimers({ toFake: ['Date'] });
  const store = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => void store.set(key, value),
    removeItem: (key: string) => void store.delete(key),
  });
  vi.stubGlobal('window', {
    google: {
      accounts: {
        oauth2: {
          initCodeClient: ({ callback }: { callback: (response: object) => void }) => ({
            requestCode: () => callback({ code: 'code', scope: google.scope }),
          }),
        },
      },
    },
  });
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (!google.online) throw new TypeError('Failed to fetch');
    if (url.startsWith(SERVER)) {
      const headers = new Headers(init.headers);
      headers.set('Origin', SITE);
      return worker.fetch(new Request(url, { ...init, headers }), env);
    }
    if (url.endsWith('/revoke')) {
      google.granted = false;
      return new Response('{}');
    }
    const form = init.body as URLSearchParams;
    if (!google.granted) return Response.json({ error: 'invalid_grant' }, { status: 400 });
    google.issued++;
    return Response.json({
      access_token: `access-${google.issued}`,
      expires_in: 3600,
      ...(form.get('grant_type') === 'authorization_code' ? { refresh_token: 'refresh-me' } : {}),
    });
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const source = () => new ServerTokenSource('client', SERVER);

describe('the website with the sign-in server', () => {
  it('stays connected after an hour and after a restart, without a click', async () => {
    const drive = new GoogleDriveProvider(source());
    await drive.connect();
    vi.setSystemTime(Date.now() + HOUR);
    expect(drive.isConnected()).toBe(false);
    expect(await drive.restore()).toBe('connected');

    vi.setSystemTime(Date.now() + 24 * HOUR);
    expect(await new GoogleDriveProvider(source()).restore()).toBe('connected');
    expect(google.issued).toBe(3);
  });

  it('keeps the refresh token out of the browser’s reach', async () => {
    await source().token(true);
    expect(atob(localStorage.getItem('reader.sync.gdrive.session')!)).not.toContain('refresh-me');
  });

  it('asks for one more sign-in from those who connected before there was a server', async () => {
    localStorage.setItem('reader.sync.gdrive.on', '1');
    expect(await new GoogleDriveProvider(source()).restore()).toBe('needs-auth');
  });

  it('asks to sign in again once the user has taken access back', async () => {
    await source().token(true);
    google.granted = false;
    await expect(source().token(false)).rejects.toBeInstanceOf(AuthRequiredError);
    expect(localStorage.getItem('reader.sync.gdrive.session')).toBeNull();
  });

  it('does not take a lost network for a lost sign-in', async () => {
    const drive = new GoogleDriveProvider(source());
    await drive.connect();
    vi.setSystemTime(Date.now() + HOUR);
    google.online = false;
    await expect(drive.restore()).rejects.toMatchObject({ code: 'google-network' });
    google.online = true;
    expect(await drive.restore()).toBe('connected');
  });

  it('does not connect without access to Drive', async () => {
    google.scope = 'openid';
    await expect(source().token(true)).rejects.toMatchObject({ code: 'google-scope' });
    expect(google.issued).toBe(0);
  });

  it('takes access back on disconnecting', async () => {
    const drive = new GoogleDriveProvider(source());
    await drive.connect();
    await drive.disconnect();
    expect(google.granted).toBe(false);
    expect(localStorage.getItem('reader.sync.gdrive.session')).toBeNull();
  });
});
