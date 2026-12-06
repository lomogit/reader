import { useSyncExternalStore } from 'react';
import {
  addBook,
  clearTombstone,
  getShelves,
  saveShelves,
  getBookFile,
  listBooks,
  listPositions,
  listTombstones,
  removeBook,
  savePosition,
} from '../core/library';
import type { ReadingPosition } from '../core/types';
import { readRemotePosition, syncLibrary, writeRemotePosition, type LocalLibrary, type SyncResult, type SyncState } from './engine';
import { FolderProvider } from './folder';
import { GoogleDriveProvider } from './googleDrive';
import { AuthRequiredError, SyncError, type SyncErrorCode, type SyncProvider } from './SyncProvider';

/**
 * The one place the app talks to sync: which provider the user chose, its state
 * for the screens, and the calls that run a sync. Screens read it with useSync().
 */

export const googleDrive = new GoogleDriveProvider();
export const folder = new FolderProvider();

const PROVIDERS = { 'google-drive': googleDrive, folder } satisfies Record<string, SyncProvider>;
export type ProviderId = keyof typeof PROVIDERS;

export type SyncStatus = 'off' | 'connecting' | 'idle' | 'syncing' | 'needs-auth' | 'error';

export interface SyncSnapshot {
  providerId: ProviderId | null;
  status: SyncStatus;
  lastSyncAt?: number;
  lastResult?: SyncResult;
  error?: SyncErrorInfo;
}

/** An error to show: a code the interface translates, and untranslated specifics if any. */
export interface SyncErrorInfo {
  code: SyncErrorCode | 'other';
  detail?: string;
}

const PROVIDER_KEY = 'reader.sync.provider';
const STATE_KEY = 'reader.sync.state';
const LAST_SYNC_KEY = 'reader.sync.lastAt';
/** A return to the app syncs again only if the last sync is older than this. */
const RESYNC_AFTER = 60_000;

const local: LocalLibrary = {
  listBooks,
  getBookFile,
  importBook: addBook,
  removeBook: (id) => removeBook(id, { remember: false }),
  listPositions,
  savePosition,
  listTombstones,
  clearTombstone,
  getShelves,
  saveShelves,
};

let snapshot: SyncSnapshot = {
  providerId: null,
  status: 'off',
  ...(readNumber(LAST_SYNC_KEY) ? { lastSyncAt: readNumber(LAST_SYNC_KEY) } : {}),
};
const listeners = new Set<() => void>();
const libraryListeners = new Set<() => void>();

function update(patch: Partial<SyncSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useSync(): SyncSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** Called after a sync may have added, removed or moved books here. */
export function onLibraryChanged(listener: () => void): () => void {
  libraryListeners.add(listener);
  return () => libraryListeners.delete(listener);
}

function readNumber(key: string): number | undefined {
  const value = Number(localStorage.getItem(key));
  return Number.isFinite(value) && value > 0 ? value : undefined;
}

function loadState(): SyncState {
  try {
    const state = JSON.parse(localStorage.getItem(STATE_KEY) ?? 'null') as SyncState | null;
    return state?.positions ? state : { positions: {} };
  } catch {
    return { positions: {} };
  }
}

function describe(error: unknown): SyncErrorInfo {
  if (error instanceof SyncError) return error.detail ? { code: error.code, detail: error.detail } : { code: error.code };
  return { code: 'other', detail: error instanceof Error ? error.message : String(error) };
}

function current(): SyncProvider | null {
  return snapshot.providerId ? PROVIDERS[snapshot.providerId] : null;
}

/** Picks up the provider chosen in an earlier visit and syncs. Called once at start. */
export async function initSync(): Promise<void> {
  const id = localStorage.getItem(PROVIDER_KEY);
  if (!id || !(id in PROVIDERS)) return;
  const providerId = id as ProviderId;
  const provider = PROVIDERS[providerId];
  update({ providerId, status: 'connecting' });
  if (provider === googleDrive) googleDrive.prepare();
  try {
    const restored = await provider.restore();
    if (restored === 'connected') {
      update({ status: 'idle' });
      void syncNow();
    } else if (restored === 'needs-auth') {
      update({ status: 'needs-auth' });
    } else {
      localStorage.removeItem(PROVIDER_KEY);
      update({ providerId: null, status: 'off' });
    }
  } catch (error) {
    update({ status: 'error', error: describe(error) });
  }

  window.addEventListener('online', () => void syncNow());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - (snapshot.lastSyncAt ?? 0) > RESYNC_AFTER) void syncNow();
  });
}

/**
 * Switches sync to a provider, or confirms the current one again after its access
 * ran out. Must be called from a click: it may open a sign-in popup or a folder picker.
 */
export async function connect(providerId: ProviderId): Promise<void> {
  const previous = current();
  const provider = PROVIDERS[providerId];
  const switching = previous !== provider;
  update({ providerId, status: 'connecting', error: undefined });
  try {
    if (switching && previous) await previous.disconnect();
    await provider.connect();
    if (switching) localStorage.removeItem(STATE_KEY); // A new remote: nothing about it is known.
    localStorage.setItem(PROVIDER_KEY, providerId);
    update({ status: 'idle' });
    await syncNow();
  } catch (error) {
    if (switching) {
      localStorage.removeItem(PROVIDER_KEY);
      update({ providerId: null, status: 'off', error: describe(error) });
    } else {
      update({ status: 'needs-auth', error: describe(error) });
    }
  }
}

export async function disconnect(): Promise<void> {
  const provider = current();
  localStorage.removeItem(PROVIDER_KEY);
  localStorage.removeItem(STATE_KEY);
  localStorage.removeItem(LAST_SYNC_KEY);
  update({ providerId: null, status: 'off', error: undefined, lastSyncAt: undefined, lastResult: undefined });
  await provider?.disconnect();
}

/**
 * Whether the provider can be used now. Access that ran out while the app was in
 * the background is renewed without asking where that is possible (the Android
 * app); otherwise the user has to confirm again.
 */
async function ready(provider: SyncProvider): Promise<boolean> {
  if (provider.isConnected()) return true;
  try {
    if ((await provider.restore()) !== 'connected') return false;
  } catch {
    return false;
  }
  if (snapshot.status === 'needs-auth') update({ status: 'idle', error: undefined });
  return true;
}

let running: Promise<void> | null = null;

/** Runs a full sync now; a call while one is running waits for it instead. */
export function syncNow(): Promise<void> {
  if (running) return running;
  const provider = current();
  if (!provider) return Promise.resolve();
  running = (async () => {
    const usable = await ready(provider);
    if (current() !== provider) {
      running = null; // Sync was switched off or moved elsewhere meanwhile.
      return;
    }
    if (!usable) {
      if (snapshot.status !== 'connecting') update({ status: 'needs-auth' });
      running = null;
      return;
    }
    update({ status: 'syncing', error: undefined });
    const state = loadState();
    try {
      const result = await syncLibrary(provider, local, state);
      const now = Date.now();
      localStorage.setItem(LAST_SYNC_KEY, String(now));
      update({ status: 'idle', lastSyncAt: now, lastResult: result });
    } catch (error) {
      console.error(error);
      if (error instanceof AuthRequiredError) update({ status: 'needs-auth', error: describe(error) });
      else update({ status: 'error', error: describe(error) });
    } finally {
      localStorage.setItem(STATE_KEY, JSON.stringify(state));
      running = null;
      for (const listener of libraryListeners) listener();
    }
  })();
  return running;
}

/** The position of a book saved by any device, or undefined if sync is off or it cannot be reached. */
export async function fetchRemotePosition(bookId: string): Promise<ReadingPosition | undefined> {
  const provider = current();
  if (!provider || !(await ready(provider))) return undefined;
  try {
    return await readRemotePosition(provider, bookId);
  } catch (error) {
    if (error instanceof AuthRequiredError) update({ status: 'needs-auth', error: describe(error) });
    else console.warn('Could not read the synced position', error);
    return undefined;
  }
}

/** Sends this device's position of a book, so the other device can continue from it. */
export async function pushRemotePosition(bookId: string, position: ReadingPosition): Promise<void> {
  const provider = current();
  if (!provider || !(await ready(provider))) return;
  try {
    await writeRemotePosition(provider, bookId, position);
  } catch (error) {
    if (error instanceof AuthRequiredError) update({ status: 'needs-auth', error: describe(error) });
    else console.warn('Could not send the position', error);
  }
}
