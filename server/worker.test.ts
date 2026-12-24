import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import worker, { type Env } from './worker';

const SITE = 'https://reader.example';
const env: Env = { GOOGLE_CLIENT_ID: 'client', GOOGLE_CLIENT_SECRET: 'secret', ALLOWED_ORIGINS: `${SITE}, http://localhost:5183` };

/** What Google answers, given the form it was sent. */
const google = vi.fn<(url: string, form: Record<string, string>) => Response>();

beforeEach(() => {
  google.mockReset();
  vi.stubGlobal('fetch', async (url: string, init: { body: URLSearchParams }) => google(url, Object.fromEntries(init.body)));
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function ask(path: string, body: unknown, { origin = SITE, method = 'POST', as = env } = {}): Promise<Response> {
  return worker.fetch(
    new Request(`https://auth.example${path}`, {
      method,
      headers: { ...(origin ? { Origin: origin } : {}), 'Content-Type': 'application/json' },
      ...(method === 'POST' ? { body: JSON.stringify(body) } : {}),
    }),
    as,
  );
}

const tokens = (extra = {}) => Response.json({ access_token: 'access', expires_in: 3599, scope: 'x', ...extra });

async function signedIn(): Promise<string> {
  google.mockReturnValueOnce(tokens({ refresh_token: 'refresh-me' }));
  return ((await (await ask('/signin', { code: 'code' })).json()) as { session: string }).session;
}

describe('the Google sign-in worker', () => {
  it('trades the code for a token and a session that hides the refresh token', async () => {
    google.mockReturnValueOnce(tokens({ refresh_token: 'refresh-me' }));
    const response = await ask('/signin', { code: 'code' });
    const body = (await response.json()) as Record<string, unknown>;

    expect(google.mock.calls[0]).toEqual([
      'https://oauth2.googleapis.com/token',
      { client_id: 'client', client_secret: 'secret', grant_type: 'authorization_code', code: 'code', redirect_uri: SITE },
    ]);
    expect(Object.keys(body).sort()).toEqual(['access_token', 'expires_in', 'session']);
    expect(atob(body.session as string)).not.toContain('refresh-me');
    expect(response.headers.get('Access-Control-Allow-Origin')).toBe(SITE);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  });

  it('tries the older redirect name when Google does not take the origin', async () => {
    google.mockReturnValueOnce(Response.json({ error: 'redirect_uri_mismatch' }, { status: 400 }));
    google.mockReturnValueOnce(tokens({ refresh_token: 'refresh-me' }));
    expect((await ask('/signin', { code: 'code' })).status).toBe(200);
    expect(google.mock.calls[1]![1].redirect_uri).toBe('postmessage');
  });

  it('renews access with the session', async () => {
    const session = await signedIn();
    google.mockReturnValueOnce(tokens());
    const response = await ask('/refresh', { session });
    expect(await response.json()).toEqual({ access_token: 'access', expires_in: 3599 });
    expect(google.mock.lastCall![1]).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'refresh-me' });
  });

  it('asks to sign in again when access was taken back or the session is not its own', async () => {
    const session = await signedIn();
    google.mockReturnValueOnce(Response.json({ error: 'invalid_grant' }, { status: 400 }));
    expect((await ask('/refresh', { session })).status).toBe(401);

    google.mockClear();
    expect((await ask('/refresh', { session: 'nonsense' })).status).toBe(401);
    expect((await ask('/refresh', { session }, { as: { ...env, GOOGLE_CLIENT_SECRET: 'another' } })).status).toBe(401);
    expect(google).not.toHaveBeenCalled();
  });

  it('does not take trouble at Google for a lost session', async () => {
    const session = await signedIn();
    google.mockReturnValueOnce(new Response('', { status: 503 }));
    expect((await ask('/refresh', { session })).status).toBe(502);
    google.mockImplementationOnce(() => {
      throw new TypeError('network');
    });
    expect((await ask('/refresh', { session })).status).toBe(502);
    google.mockReturnValueOnce(Response.json({ error: 'invalid_client' }, { status: 401 }));
    const misconfigured = await ask('/refresh', { session });
    expect(misconfigured.status).toBe(500);
    expect(await misconfigured.json()).toEqual({ error: 'invalid_client' });
  });

  it('revokes the refresh token', async () => {
    const session = await signedIn();
    google.mockReturnValueOnce(new Response('{}'));
    expect((await ask('/revoke', { session })).status).toBe(200);
    expect(google.mock.lastCall).toEqual(['https://oauth2.googleapis.com/revoke', { token: 'refresh-me' }]);
  });

  it('answers only the sites it knows', async () => {
    expect((await ask('/signin', { code: 'code' }, { origin: 'https://evil.example' })).status).toBe(403);
    expect((await ask('/signin', { code: 'code' }, { origin: '' })).status).toBe(403);
    expect(google).not.toHaveBeenCalled();

    const preflight = await ask('/signin', null, { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('Access-Control-Allow-Headers')).toBe('Content-Type');
  });

  it('refuses what it does not understand', async () => {
    expect((await ask('/signin', {})).status).toBe(400);
    expect((await ask('/elsewhere', {})).status).toBe(404);
    expect((await ask('/signin', null, { method: 'GET' })).status).toBe(405);
  });
});
