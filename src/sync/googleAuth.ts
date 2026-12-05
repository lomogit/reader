import { Capacitor, registerPlugin } from '@capacitor/core';
import { AuthRequiredError, SyncError } from './SyncProvider';

/** A hidden folder in the user's Drive that only this app sees. */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';

export interface AccessToken {
  value: string;
  /** Milliseconds since the epoch, a minute before Google stops accepting it. */
  expiresAt: number;
}

/**
 * Where access tokens for Drive come from. The app is registered with Google once
 * by its developer; users only pick an account and agree, never handle any key.
 */
export interface TokenSource {
  /** Whether sign-in can work here at all. */
  isAvailable(): boolean;
  /** Gets ready ahead of the click that connects, if there is anything to load. */
  prepare(): void;
  /**
   * A fresh token. Interactive, it may show Google's account and consent screens
   * (call it from a click); otherwise it throws AuthRequiredError when it would have to.
   */
  token(interactive: boolean): Promise<AccessToken>;
  /** Drops a token Google refused, so the next one is new. */
  forget(token: string): Promise<void>;
  /** Takes back the access the user gave, on disconnecting. */
  revoke(token: string | undefined): Promise<void>;
}

/** About an hour, as Google gives them; a minute is kept in reserve. */
const TOKEN_LIFETIME = 3600;
const expiresIn = (seconds: number) => Date.now() + (seconds - 60) * 1000;

async function revokeOverHttp(token: string | undefined): Promise<void> {
  if (!token) return;
  await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(token)}`, { method: 'POST' }).catch(
    () => undefined,
  );
}

// ---------- Android app: the system's own Google screens ----------

interface GoogleDriveAuthPlugin {
  authorize(options: { interactive: boolean }): Promise<{ accessToken: string }>;
  clearToken(options: { token: string }): Promise<void>;
  revoke(): Promise<void>;
}

/** The plugin in android/app (GoogleDriveAuthPlugin.java). */
const nativeAuth = registerPlugin<GoogleDriveAuthPlugin>('GoogleDriveAuth');

/** The code the plugin rejected with: 'needs-consent', 'cancelled', 'not-registered', 'network'… */
function pluginCode(error: unknown): string {
  return typeof error === 'object' && error && 'code' in error ? String((error as { code: unknown }).code) : '';
}

export class NativeTokenSource implements TokenSource {
  isAvailable(): boolean {
    return true;
  }

  prepare(): void {}

  async token(interactive: boolean): Promise<AccessToken> {
    try {
      const { accessToken } = await nativeAuth.authorize({ interactive });
      return { value: accessToken, expiresAt: expiresIn(TOKEN_LIFETIME) };
    } catch (error) {
      const code = pluginCode(error);
      if (code === 'needs-consent') throw new AuthRequiredError('google-session');
      if (code === 'cancelled') throw new SyncError('google-popup-closed');
      if (code === 'not-registered') throw new SyncError('google-not-registered');
      if (code === 'network') throw new SyncError('google-network');
      if (code === 'scope') throw new SyncError('google-scope');
      throw new SyncError('google-signin', error instanceof Error ? error.message : String(error));
    }
  }

  async forget(token: string): Promise<void> {
    await nativeAuth.clearToken({ token }).catch(() => undefined);
  }

  async revoke(token: string | undefined): Promise<void> {
    await nativeAuth.revoke().catch(() => revokeOverHttp(token));
  }
}

// ---------- Website: Google Identity Services ----------

// Minimal types for Google Identity Services, loaded from Google at run time.
interface TokenResponse {
  access_token: string;
  expires_in: number | string;
  error?: string;
  error_description?: string;
}
interface TokenClient {
  requestAccessToken(options?: { prompt?: '' | 'none' | 'consent' | 'select_account' }): void;
}
interface GoogleOAuth2 {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (response: TokenResponse) => void;
    error_callback?: (error: { type: string; message?: string }) => void;
  }): TokenClient;
  hasGrantedAllScopes(response: TokenResponse, scope: string): boolean;
  revoke(token: string, done?: () => void): void;
}
declare global {
  interface Window {
    google?: { accounts?: { oauth2?: GoogleOAuth2 } };
  }
}

const GIS_SRC = 'https://accounts.google.com/gsi/client';
/** Set once the user has agreed: later sign-ins skip the consent screen. */
const AGREED_KEY = 'reader.sync.gdrive.connected';

let gisLoading: Promise<GoogleOAuth2> | null = null;

function loadGis(): Promise<GoogleOAuth2> {
  const ready = window.google?.accounts?.oauth2;
  if (ready) return Promise.resolve(ready);
  gisLoading ??= new Promise<GoogleOAuth2>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.onload = () => {
      const oauth2 = window.google?.accounts?.oauth2;
      if (oauth2) resolve(oauth2);
      else reject(new SyncError('google-script'));
    };
    script.onerror = () => {
      gisLoading = null;
      reject(new SyncError('google-script'));
    };
    document.head.append(script);
  });
  return gisLoading;
}

/**
 * The browser's token flow. A token lasts about an hour and a new one needs a
 * click (the popup is blocked otherwise), so it never refreshes on its own.
 */
export class WebTokenSource implements TokenSource {
  constructor(private readonly clientId: string | undefined) {}

  isAvailable(): boolean {
    return !!this.clientId;
  }

  prepare(): void {
    if (this.clientId) loadGis().catch(() => {});
  }

  async token(interactive: boolean): Promise<AccessToken> {
    if (!this.clientId) throw new SyncError('google-not-configured');
    if (!interactive) throw new AuthRequiredError('google-session');
    const oauth2 = await loadGis();
    const known = localStorage.getItem(AGREED_KEY) === '1';
    const response = await new Promise<TokenResponse>((resolve, reject) => {
      const client = oauth2.initTokenClient({
        client_id: this.clientId!,
        scope: DRIVE_SCOPE,
        callback: (result) =>
          result.error ? reject(new SyncError('google-signin', result.error_description ?? result.error)) : resolve(result),
        error_callback: (error) =>
          reject(
            error.type === 'popup_closed'
              ? new SyncError('google-popup-closed')
              : error.type === 'popup_failed_to_open'
                ? new SyncError('google-popup-blocked')
                : new SyncError('google-signin', error.message),
          ),
      });
      client.requestAccessToken({ prompt: known ? '' : 'consent' });
    });
    if (!oauth2.hasGrantedAllScopes(response, DRIVE_SCOPE)) throw new SyncError('google-scope');
    localStorage.setItem(AGREED_KEY, '1');
    return { value: response.access_token, expiresAt: expiresIn(Number(response.expires_in) || TOKEN_LIFETIME) };
  }

  async forget(): Promise<void> {}

  async revoke(token: string | undefined): Promise<void> {
    localStorage.removeItem(AGREED_KEY);
    if (token && window.google?.accounts?.oauth2) window.google.accounts.oauth2.revoke(token);
    else await revokeOverHttp(token);
  }
}

/** Android's screens in the app, Google's script on the website. */
export function defaultTokenSource(): TokenSource {
  return Capacitor.isNativePlatform()
    ? new NativeTokenSource()
    : new WebTokenSource(import.meta.env.VITE_GOOGLE_CLIENT_ID?.trim() || undefined);
}
