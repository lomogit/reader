import { Capacitor } from '@capacitor/core';
import { useSyncExternalStore } from 'react';

/**
 * The installed-app side of the page: the service worker, the browser's offer to
 * install, and books shared to the app from other Android apps.
 */

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PwaSnapshot {
  /** Set when a new version is downloaded and waiting; calling it switches to it. */
  applyUpdate: (() => void) | null;
  /** Set when the browser allows installing the app from a button. */
  install: (() => Promise<void>) | null;
}

let snapshot: PwaSnapshot = { applyUpdate: null, install: null };
const listeners = new Set<() => void>();

function update(patch: Partial<PwaSnapshot>): void {
  snapshot = { ...snapshot, ...patch };
  for (const listener of listeners) listener();
}

export function usePwa(): PwaSnapshot {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => snapshot,
  );
}

export function initPwa(): void {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    const prompt = event as BeforeInstallPromptEvent;
    update({
      install: async () => {
        await prompt.prompt();
        await prompt.userChoice;
        update({ install: null });
      },
    });
  });
  window.addEventListener('appinstalled', () => update({ install: null }));

  // In development every file changes all the time: no service worker there.
  // The Android app carries its files inside the APK and updates through a new APK.
  if (!import.meta.env.PROD || !('serviceWorker' in navigator) || Capacitor.isNativePlatform()) return;
  void registerServiceWorker();
}

async function registerServiceWorker(): Promise<void> {
  let registration: ServiceWorkerRegistration;
  try {
    registration = await navigator.serviceWorker.register('./sw.js');
  } catch (error) {
    console.warn('Service worker registration failed', error);
    return;
  }

  let switching = false;
  const offer = (worker: ServiceWorker) =>
    update({
      applyUpdate: () => {
        switching = true;
        worker.postMessage('skip-waiting');
      },
    });

  // The first install also takes control, but only an update the user agreed to reloads the page.
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (switching) window.location.reload();
  });

  if (registration.waiting && navigator.serviceWorker.controller) offer(registration.waiting);
  registration.addEventListener('updatefound', () => {
    const worker = registration.installing;
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) offer(worker);
    });
  });

  // An installed app can stay open for days: look for a new version on every return to it.
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') registration.update().catch(() => {});
  });
}

/** Files another app shared to this one (see the service worker), removed from the queue as they are read. */
export async function takeSharedFiles(): Promise<File[]> {
  const url = new URL(window.location.href);
  if (!url.searchParams.has('shared') || !('caches' in window)) return [];
  url.searchParams.delete('shared');
  window.history.replaceState(null, '', url);

  const cache = await caches.open('reader-shared');
  const files: File[] = [];
  for (const request of await cache.keys()) {
    const response = await cache.match(request);
    if (response) {
      const name = decodeURIComponent(response.headers.get('X-File-Name') ?? 'book');
      files.push(new File([await response.blob()], name, { type: response.headers.get('Content-Type') ?? '' }));
    }
    await cache.delete(request);
  }
  return files;
}
