/**
 * The website's helper for Google sign-in, a Cloudflare Worker.
 *
 * Google renews access without asking the user only for whoever holds the client's
 * secret, and a web page cannot keep one. So the page asks this worker instead: it
 * trades the code from Google's sign-in window for tokens, and later fetches new
 * access tokens. Books and positions never pass through here.
 *
 * Nothing is stored: the long-lived refresh token goes back to the browser
 * encrypted (the "session"), and only this worker can open it.
 */

export interface Env {
  GOOGLE_CLIENT_ID: string;
  /** Set with `wrangler secret put`, never written in the repository. */
  GOOGLE_CLIENT_SECRET: string;
  /** Sites that may ask, separated by commas. */
  ALLOWED_ORIGINS: string;
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke';

interface GoogleTokens {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
}

/** An answer to the page other than success. 401 means the user has to sign in again. */
class Refusal extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
  ) {
    super(code);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get('Origin') ?? '';
    const allowed = env.ALLOWED_ORIGINS.split(',').map((entry) => entry.trim());
    if (!origin || !allowed.includes(origin)) return new Response('Forbidden', { status: 403 });

    const headers = {
      'Access-Control-Allow-Origin': origin,
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type',
      'Access-Control-Max-Age': '86400',
      'Cache-Control': 'no-store',
      Vary: 'Origin',
    };
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });

    try {
      return Response.json(await answer(request, env, origin), { headers });
    } catch (error) {
      if (!(error instanceof Refusal)) console.error(error);
      const refusal = error instanceof Refusal ? error : new Refusal(500, 'internal');
      return Response.json({ error: refusal.code }, { status: refusal.status, headers });
    }
  },
};

async function answer(request: Request, env: Env, origin: string): Promise<unknown> {
  if (request.method !== 'POST') throw new Refusal(405, 'method');
  if (!env.GOOGLE_CLIENT_SECRET) throw new Refusal(500, 'no-client-secret');
  const body = (await request.json().catch(() => null)) as { code?: unknown; session?: unknown } | null;

  switch (new URL(request.url).pathname) {
    case '/signin': {
      const tokens = await signIn(env, text(body?.code), origin);
      return {
        access_token: tokens.access_token,
        expires_in: tokens.expires_in,
        ...(tokens.refresh_token ? { session: await seal(env, tokens.refresh_token) } : {}),
      };
    }
    case '/refresh': {
      const refreshToken = await unseal(env, text(body?.session));
      const tokens = await askGoogle(env, { grant_type: 'refresh_token', refresh_token: refreshToken });
      return { access_token: tokens.access_token, expires_in: tokens.expires_in };
    }
    case '/revoke': {
      const token = await unseal(env, text(body?.session));
      const response = await post(REVOKE_URL, { token });
      // 400 is Google's answer for a token that no longer works: nothing left to revoke.
      if (!response.ok && response.status !== 400) throw new Refusal(502, 'google-unavailable');
      return {};
    }
    default:
      throw new Refusal(404, 'path');
  }
}

function text(value: unknown): string {
  if (typeof value !== 'string' || !value) throw new Refusal(400, 'request');
  return value;
}

async function signIn(env: Env, code: string, origin: string): Promise<GoogleTokens> {
  const grant = { grant_type: 'authorization_code', code };
  try {
    // For the sign-in popup Google takes the page's origin as the redirect address…
    return await askGoogle(env, { ...grant, redirect_uri: origin });
  } catch (error) {
    if (!(error instanceof Refusal) || error.code !== 'redirect_uri_mismatch') throw error;
    // …and 'postmessage' is the older name for the same thing.
    return askGoogle(env, { ...grant, redirect_uri: 'postmessage' });
  }
}

function post(url: string, fields: Record<string, string>): Promise<Response> {
  return fetch(url, { method: 'POST', body: new URLSearchParams(fields) }).catch(() => {
    throw new Refusal(502, 'google-unavailable');
  });
}

async function askGoogle(env: Env, fields: Record<string, string>): Promise<GoogleTokens> {
  const response = await post(TOKEN_URL, {
    client_id: env.GOOGLE_CLIENT_ID,
    client_secret: env.GOOGLE_CLIENT_SECRET,
    ...fields,
  });
  if (response.ok) return (await response.json()) as GoogleTokens;
  if (response.status >= 500 || response.status === 429) throw new Refusal(502, 'google-unavailable');
  const { error = 'google' } = (await response.json().catch(() => ({}))) as { error?: string };
  // The code or the refresh token no longer works: used up, revoked, or not used for months.
  throw new Refusal(error === 'invalid_grant' ? 401 : 500, error);
}

// ---------- The session: the refresh token, encrypted ----------

const IV_LENGTH = 12;

/** Made from the client's secret, so there is no second secret to set up; a new one signs everybody out. */
async function sessionKey(env: Env): Promise<CryptoKey> {
  const secret = await crypto.subtle.importKey('raw', new TextEncoder().encode(env.GOOGLE_CLIENT_SECRET), 'HKDF', false, [
    'deriveKey',
  ]);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(), info: new TextEncoder().encode('reader-session-v1') },
    secret,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function seal(env: Env, refreshToken: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    await sessionKey(env),
    new TextEncoder().encode(refreshToken),
  );
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(data)));
}

async function unseal(env: Env, session: string): Promise<string> {
  const key = await sessionKey(env);
  try {
    const bytes = Uint8Array.from(atob(session), (char) => char.charCodeAt(0));
    const data = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.slice(0, IV_LENGTH) }, key, bytes.slice(IV_LENGTH));
    return new TextDecoder().decode(data);
  } catch {
    // Damaged, or sealed with an earlier secret.
    throw new Refusal(401, 'session');
  }
}
