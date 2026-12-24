import { defaultTokenSource, type AccessToken, type TokenSource } from './googleAuth';
import { AuthRequiredError, NotFoundError, SyncError, type RemoteFile, type SyncProvider } from './SyncProvider';

const API = 'https://www.googleapis.com/drive/v3';
const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const TOKEN_KEY = 'reader.sync.gdrive.token';
/** Set while the user has Drive chosen and connected, across visits. */
const CONNECTED_KEY = 'reader.sync.gdrive.on';
/** Earlier versions kept the same flag under this name. */
const OLD_CONNECTED_KEY = 'reader.sync.gdrive.connected';
/** Above this a file goes up in a resumable upload instead of a single request. */
const SIMPLE_UPLOAD_LIMIT = 5 * 1024 * 1024;

interface DriveFile {
  id: string;
  name: string;
  size?: string;
  md5Checksum?: string;
  modifiedTime?: string;
}

/**
 * Syncs through the app's own hidden folder on Google Drive (appDataFolder),
 * scope drive.appdata. Every file is stored flat under its full path as the
 * name, e.g. "positions/<id>.json".
 *
 * Tokens come from a TokenSource: in the Android app, and on a website with the
 * sign-in server, a new one is fetched silently whenever the old one runs out; on a
 * website without it that needs a click, so the status becomes "needs-auth" until
 * the user confirms.
 */
export class GoogleDriveProvider implements SyncProvider {
  readonly id = 'google-drive';
  #token: AccessToken | null = null;
  /** path → Drive file id, filled by list(). */
  #ids = new Map<string, string>();
  #listed = false;

  constructor(private readonly auth: TokenSource = defaultTokenSource()) {
    try {
      const stored = JSON.parse(localStorage.getItem(TOKEN_KEY) ?? 'null') as AccessToken | null;
      if (stored && stored.expiresAt > Date.now()) this.#token = stored;
      if (localStorage.getItem(OLD_CONNECTED_KEY) === '1') localStorage.setItem(CONNECTED_KEY, '1');
    } catch {
      // A damaged stored token is the same as none.
    }
  }

  isAvailable(): boolean {
    return this.auth.isAvailable();
  }

  /** Loads what sign-in needs ahead of time, so the click that connects can open it at once. */
  prepare(): void {
    this.auth.prepare();
  }

  #keep(token: AccessToken): void {
    this.#token = token;
    localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
  }

  async connect(): Promise<void> {
    this.#keep(await this.auth.token(true));
    localStorage.setItem(CONNECTED_KEY, '1');
  }

  async restore(): Promise<'connected' | 'needs-auth' | 'disconnected'> {
    if (localStorage.getItem(CONNECTED_KEY) !== '1') return 'disconnected';
    if (this.isConnected()) return 'connected';
    try {
      this.#keep(await this.auth.token(false));
      return 'connected';
    } catch (error) {
      // Without a network the sign-in may still be good: that is no reason to ask for it again.
      if (error instanceof SyncError && error.code === 'google-network') throw error;
      return 'needs-auth';
    }
  }

  async disconnect(): Promise<void> {
    const token = this.#token?.value;
    this.#token = null;
    this.#ids.clear();
    this.#listed = false;
    localStorage.removeItem(TOKEN_KEY);
    localStorage.removeItem(CONNECTED_KEY);
    localStorage.removeItem(OLD_CONNECTED_KEY);
    await this.auth.revoke(token);
  }

  isConnected(): boolean {
    return !!this.#token && this.#token.expiresAt > Date.now();
  }

  /** A usable token: the one kept, else a new one fetched without asking the user. */
  async #currentToken(): Promise<string> {
    if (!this.isConnected()) {
      if (localStorage.getItem(CONNECTED_KEY) !== '1') throw new AuthRequiredError('google-session');
      this.#keep(await this.auth.token(false));
    }
    return this.#token!.value;
  }

  async #fetch(url: string, init: RequestInit = {}, retried = false): Promise<Response> {
    const token = await this.#currentToken();
    const headers = new Headers(init.headers);
    headers.set('Authorization', `Bearer ${token}`);
    const response = await fetch(url, { ...init, headers });
    if (response.status === 401) {
      this.#token = null;
      localStorage.removeItem(TOKEN_KEY);
      await this.auth.forget(token);
      // Google dropped the token early (revoked, password changed): one quiet try for a new one.
      if (!retried && !(init.body instanceof ReadableStream)) return this.#fetch(url, init, true);
      throw new AuthRequiredError('google-session');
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
    throw new SyncError('google-http', `${response.status}${detail ? `: ${detail}` : ''}`);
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
      if (!session) throw new SyncError('google-upload');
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
