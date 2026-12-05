/* The app's service worker. Built by the plugin in vite.config.ts, which fills in
   the two placeholders below; it is not bundled or type-checked with the app. */

const VERSION = __VERSION__;
/** Every file of this build, relative to the app's folder. */
const PRECACHE = __PRECACHE__;

const CACHE = `reader-app-${VERSION}`;
/** Books shared to the app from another Android app wait here until the page picks them up. */
const SHARED = 'reader-shared';

const scoped = (path) => new URL(path, self.registration.scope).href;

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(PRECACHE.map(scoped))));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('reader-app-') && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

// The page asks for the new version to take over once the user agrees.
self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return; // Google sign-in and Drive go to the network as is.

  if (request.method === 'POST' && url.href === scoped('share-target')) {
    event.respondWith(receiveShare(request));
    return;
  }
  if (request.method !== 'GET') return;

  // The app is one page: any address inside it opens index.html, from the cache first.
  if (request.mode === 'navigate') {
    event.respondWith(
      caches.match(scoped('index.html'), { ignoreVary: true }).then((cached) => cached ?? fetch(request)),
    );
    return;
  }

  // ignoreVary: servers send "Vary: Origin", and a module script's request carries an Origin
  // the cached one did not. Each build's files are its own, so the URL alone is enough.
  event.respondWith(caches.match(request, { ignoreVary: true }).then((cached) => cached ?? fetch(request)));
});

/** Keeps the shared files and sends the user to the library, which adds them. */
async function receiveShare(request) {
  try {
    const form = await request.formData();
    const cache = await caches.open(SHARED);
    let n = 0;
    for (const file of form.getAll('books')) {
      if (!(file instanceof File)) continue;
      await cache.put(
        scoped(`shared/${Date.now()}-${n++}`),
        new Response(file, {
          headers: {
            'Content-Type': file.type || 'application/octet-stream',
            'X-File-Name': encodeURIComponent(file.name),
          },
        }),
      );
    }
  } catch (error) {
    console.error('Не вдалося прийняти файл', error);
  }
  return Response.redirect(scoped('./?shared=1'), 303);
}
