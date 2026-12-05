import { AuthRequiredError, NotFoundError, type RemoteFile, type SyncProvider } from './SyncProvider';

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

/** A hidden folder in the user's Drive that only this app sees. */
const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const GIS_SRC = 'https://accounts.google.com/gsi/client';
const TOKEN_KEY = 'reader.sync.gdrive.token';
const CONNECTED_KEY = 'reader.sync.gdrive.connected';
/** Above this a file goes up in a resumable upload instead of a single request. */
const SIMPLE_UPLOAD_LIMIT = 5 * 1024 * 1024;

interface StoredToken {
  value: string;
  expiresAt: number;
}

interface DriveFile {
  id: string;
  name: string;
  size?: string;
  md5Checksum?: string;
  modifiedTime?: string;
}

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
      else reject(new Error('Бібліотека входу Google не завантажилась'));
    };
    script.onerror = () => {
      gisLoading = null;
      reject(new Error('Не вдалося завантажити вхід Google. Перевірте з’єднання з інтернетом.'));
    };
    document.head.append(script);
  });
  return gisLoading;
}

/**
 * Syncs through the app's own hidden folder on Google Drive (appDataFolder).
 * Every file is stored flat under its full path as the name, e.g. "positions/<id>.json".
 *
 * Sign-in is the browser-only token flow: an access token lasts about an hour and
 * a new one needs a click (the popup is blocked otherwise), so after that the
 * status becomes "needs-auth" until the user confirms.
 */
export class GoogleDriveProvider implements SyncProvider {
  readonly id = 'google-drive';
  #token: StoredToken | null = null;
  /** path → Drive file id, filled by list(). */
  #ids = new Map<string, string>();
  #listed = false;

  constructor(private readonly clientId: string | undefined) {
    try {
      const stored = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as StoredToken | null;
      if (stored && stored.expiresAt > Date.now()) this.#token = stored;
    } catch {
      // A damaged stored token is the same as none.
    }
  }

  isAvailable(): boolean {
    return !!this.clientId;
  }

  /** Loads Google's sign-in script ahead of time, so the click that connects can open the popup at once. */
  prepare(): void {
    if (this.clientId) loadGis().catch(() => {});
  }

  async connect(): Promise<void> {
    if (!this.clientId) throw new Error('Google Диск не налаштовано: немає VITE_GOOGLE_CLIENT_ID');
    const oauth2 = await loadGis();
    const known = localStorage.getItem(CONNECTED_KEY) === '1';
    const response = await new Promise<TokenResponse>((resolve, reject) => {
      const client = oauth2.initTokenClient({
        client_id: this.clientId!,
        scope: SCOPE,
        callback: (result) => (result.error ? reject(new Error(result.error_description ?? result.error)) : resolve(result)),
        error_callback: (error) =>
          reject(
            new Error(
              error.type === 'popup_closed'
                ? 'Вікно входу Google закрито'
                : error.type === 'popup_failed_to_open'
                  ? 'Браузер заблокував вікно входу Google. Дозвольте спливні вікна для цього сайту.'
                  : (error.message ?? 'Не вдалося увійти в Google'),
            ),
          ),
      });
      client.requestAccessToken({ prompt: known ? '' : 'consent' });
    });
    if (!oauth2.hasGrantedAllScopes(response, SCOPE)) {
      throw new Error('Потрібно дозволити доступ до Google Диска, інакше синхронізація не працюватиме');
    }
    this.#token = { value: response.access_token, expiresAt: Date.now() + (Number(response.expires_in) - 60) * 1000 };
    localStorage.setItem(TOKEN_KEY, JSON.stringify(this.#token));
    localStorage.setItem(CONNECTED_KEY, '1');
  }

  async restore(): Promise<'connected' | 'needs-auth' | 'disconnected'> {
    if (localStorage.getItem(CONNECTED_KEY) !== '1') return 'disconnected';
    return this.isConnected() ? 'connected' : 'needs-auth';
  }

  async disconnect(): Promise<void> {
    const token = this.#token?.value;
    this.#token = null;
    this.#ids.clear();
    this.#listed = false;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(CONNECTED_KEY);
    if (token) window.google?.accounts?.oauth2?.revoke(token);
  }

  isConnected(): boolean {
    return !!this.#token && this.#token.expiresAt > Date.now();
  }

  async #fetch(url: string, init: RequestInit = {}): Promise<Response> {
    if (!this.isConnected()) throw new AuthRequiredError('Сеанс Google завершився — увійдіть знову');
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${this.#token!.value}`);
    const response = await fetch(url, { ...init, headers });
    if (response.status === 401) {
      this.#token = null;
      localStorage.removeItem(TOKEN_KEY);
      throw new AuthRequiredError('Сеанс Google завершився — увійдіть знову');
    }
    return response;
  }

  async #check(response: Response): Promise<Response> {
    if (response.ok) return response;
    let detail = '';
    try {
      detail = ((await response.json()) as { error?: { message?: string } }).error?.message ?? '';
    } catch {
      // No JSON body.
    }
    throw new Error(`Google Диск відповів помилкою ${response.status}${detail ? `: ${detail}` : ''}`);
  }

  async list(prefix: string): Promise<RemoteFile[]> {
    const ids = new Map<string, string>();
    const out: RemoteFile[] = [];
    let pageToken: string | undefined;
    do {
      const params = new URLSearchParams({
        spaces: 'appDataFolder',
        fields: 'nextPageToken,files(id,name,size,md5Checksum,modifiedTime)',
        pageSize: '1000',
        orderBy: 'modifiedTime desc',
      });
      if (pageToken) params.set('pageToken', pageToken);
      const data = (await (await this.#check(await this.#fetch(`${API}/files?${params}`))).json()) as {
        files: DriveFile[];
        nextPageToken?: string;
      };
      for (const file of data.files) {
        // Two devices creating the same path at once leave two files: the newest one counts.
        if (ids.has(file.name)) continue;
        ids.set(file.name, file.id);
        if (!file.name.startsWith(prefix)) continue;
        out.push({
          path: file.name,
          revision: file.md5Checksum ?? file.modifiedTime ?? file.id,
          size: Number(file.size ?? 0),
        });
      }
      pageToken = data.nextPageToken;
    } while (pageToken);
    this.#ids = ids;
    this.#listed = true;
    return out;
  }

  async #idOf(path: string): Promise<string | undefined> {
    if (!this.#ids.has(path) && !this.#listed) await this.list('');
    return this.#ids.get(path);
  }

  async read(path: string): Promise<Blob> {
    let id = await this.#idOf(path);
    if (!id) {
      // Maybe another device created it since the last listing.
      await this.list('');
      id = this.#ids.get(path);
    }
    if (!id) throw new NotFoundError(path);
    const response = await this.#fetch(`${API}/files/${id}?alt=media`);
    if (response.status === 404) {
      this.#ids.delete(path);
      throw new NotFoundError(path);
    }
    return (await this.#check(response)).blob();
  }

  async write(path: string, data: Blob): Promise<void> {
    const id = await this.#idOf(path);
    const type = data.type || 'application/octet-stream';
    let created: { id: string };

    if (data.size <= SIMPLE_UPLOAD_LIMIT) {
      if (id) {
        created = (await (
          await this.#check(
            await this.#fetch(`${UPLOAD}/files/${id}?uploadType=media&fields=id`, {
              method: 'PATCH',
              headers: { 'Content-Type': type },
              body: data,
            }),
          )
        ).json()) as { id: string };
      } else {
        const boundary = `reader-${crypto.randomUUID()}`;
        const metadata = JSON.stringify({ name: path, parents: ['appDataFolder'] });
        const body = new Blob([
          `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n`,
          `--${boundary}\r\nContent-Type: ${type}\r\n\r\n`,
          data,
          `\r\n--${boundary}--`,
        ]);
        created = (await (
          await this.#check(
            await this.#fetch(`${UPLOAD}/files?uploadType=multipart&fields=id`, {
              method: 'POST',
              headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
              body,
            }),
          )
        ).json()) as { id: string };
      }
    } else {
      const start = await this.#check(
        await this.#fetch(id ? `${UPLOAD}/files/${id}?uploadType=resumable&fields=id` : `${UPLOAD}/files?uploadType=resumable&fields=id`, {
          method: id ? 'PATCH' : 'POST',
          headers: {
            'Content-Type': 'application/json; charset=UTF-8',
            'X-Upload-Content-Type': type,
            'X-Upload-Content-Length': String(data.size),
          },
          body: JSON.stringify(id ? {} : { name: path, parents: ['appDataFolder'] }),
        }),
      );
      const session = start.headers.get('Location');
      if (!session) throw new Error('Google Диск не почав завантаження файлу');
      created = (await (
        await this.#check(await this.#fetch(session, { method: 'PUT', headers: { 'Content-Type': type }, body: data }))
      ).json()) as { id: string };
    }
    this.#ids.set(path, created.id);
  }

  async remove(path: string): Promise<void> {
    const id = await this.#idOf(path);
    if (!id) return;
    const response = await this.#fetch(`${API}/files/${id}`, { method: 'DELETE' });
    this.#ids.delete(path);
    if (response.status !== 404) await this.#check(response);
  }
}
