/**
 * A place the library can be synchronised to. The user picks one in settings:
 * Google Drive, a folder on disk (itself kept in step by any tool), and so on.
 *
 * A provider is deliberately no more than a small remote file store. Everything
 * that knows about books and positions lives above it (see engine.ts), so a new
 * place to sync to is only these few methods.
 *
 * Layout inside the provider's root:
 *   books/<bookId>/<fileName>      the book file, written once
 *   books/<bookId>/record.json     its BookRecord without the cover
 *   positions/<bookId>.json        the latest ReadingPosition
 *   deleted/<bookId>.json          { deletedAt }: the book was removed on some device
 *   shelves.json                   folders and "reading now" (see core/shelves.ts)
 */
export interface SyncProvider {
  /** Stable id stored in settings, e.g. 'google-drive'. */
  readonly id: string;

  /** Whether this provider can work here at all (a configured client id, a browser API). */
  isAvailable(): boolean;

  /**
   * Asks the user to sign in or pick the folder; resolves once it can be used.
   * Must be called from a click: it may open a popup or a picker.
   */
  connect(): Promise<void>;
  /**
   * Picks up a connection made in an earlier visit without asking the user.
   * 'needs-auth' means it was connected but the user has to confirm again (connect()).
   */
  restore(): Promise<'connected' | 'needs-auth' | 'disconnected'>;
  disconnect(): Promise<void>;
  isConnected(): boolean;

  /** Paths under `prefix`, with a revision that changes whenever the file does. */
  list(prefix: string): Promise<RemoteFile[]>;
  /** Throws NotFoundError when there is no such file. */
  read(path: string): Promise<Blob>;
  write(path: string, data: Blob): Promise<void>;
  /** Removing a file that is not there is not an error. */
  remove(path: string): Promise<void>;
}

export interface RemoteFile {
  path: string;
  /** Opaque: a Drive checksum, a modification time — only compared for equality. */
  revision: string;
  size: number;
}

/** What went wrong, as a code the interface turns into a message in the user's language. */
export type SyncErrorCode =
  | 'google-not-configured'
  | 'google-script'
  | 'google-popup-closed'
  | 'google-popup-blocked'
  | 'google-signin'
  | 'google-scope'
  | 'google-session'
  | 'google-http'
  | 'google-upload'
  | 'google-not-registered'
  | 'google-network'
  | 'folder-unsupported'
  | 'folder-permission'
  | 'bad-path'
  | 'cancelled';

export class SyncError extends Error {
  constructor(
    readonly code: SyncErrorCode,
    /** Untranslated specifics from the service, shown after the message. */
    readonly detail?: string,
  ) {
    super(detail ? `${code}: ${detail}` : code);
    this.name = 'SyncError';
  }
}

/** The provider lost its access (an expired sign-in, a revoked folder permission). */
export class AuthRequiredError extends SyncError {
  constructor(code: 'google-session' | 'folder-permission') {
    super(code);
    this.name = 'AuthRequiredError';
  }
}

export class NotFoundError extends Error {
  constructor(path: string) {
    super(`No file at ${path}`);
    this.name = 'NotFoundError';
  }
}
