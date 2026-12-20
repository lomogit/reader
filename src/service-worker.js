/* The app's service worker. Built by the plugin in vite.config.ts, which fills in
   the two placeholders below; it is not bundled or type-checked with the app. */

const VERSION = __VERSION__;
/** Every file of this build, relative to the app's folder. */
const PRECACHE = __PRECACHE__;

const CACHE = `reader-app-${VERSION}`;
/** Books shared to the app from another Android app wait here until the page picks them up. */
const SHARED = 'reader-shared';

const INDEX = 'index.html';

const scoped = (path) => new URL(path, self.registration.scope).href;

/** Set when the version in use cannot open: this one then takes over at once and reloads its pages. */
let replacingBroken = false;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        // 'reload' goes past the browser's HTTP cache, which may still hold the previous
        // build's index.html: cached beside this build's files, it would ask for files that are gone.
        await Promise.all(
          PRECACHE.map(async (path) => {
            const response = await fetch(new Request(scoped(path), { cache: 'reload' }));
            if (!response.ok) throw new Error(`${path}: ${response.status}`);
            await cache.put(scoped(path), response);
          }),
        );
        // The server itself may still hand out the old page for a few minutes after a deploy.
        const missing = await missingFiles(cache);
        if (missing.length) throw new Error(`index.html is from another build, it asks for ${missing.join(', ')}`);
      } catch (error) {
        // Not installed; the browser tries again on its next look for updates.
        await caches.delete(CACHE);
        throw error;
      }
      if (await inUseIsBroken()) {
        replacingBroken = true;
        await self.skipWaiting();
      }
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('reader-app-') && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
      if (replacingBroken) {
        for (const client of await self.clients.matchAll({ type: 'window' })) {
          client.navigate(client.url).catch(() => {});
        }
      }
    })(),
  );
});

/** The app's own files that the cached index.html asks for but the cache does not have. */
async function missingFiles(cache) {
  const page = await cache.match(scoped(INDEX), { ignoreVary: true });
  if (!page) return [INDEX];
  const html = await page.text();
  const missing = [];
  for (const [, path] of html.matchAll(/(?:src|href)="\.\/([^"#?]+)"/g)) {
    if (!(await cache.match(scoped(path), { ignoreVary: true }))) missing.push(path);
  }
  return missing;
}

/** True when an earlier version is installed and its page asks for files it does not have. */
async function inUseIsBroken() {
  for (const key of await caches.keys()) {
    if (!key.startsWith('reader-app-') || key === CACHE) continue;
    if ((await missingFiles(await caches.open(key))).length) return true;
  }
  return false;
}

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
  // The privacy policy is a page of its own that Google links to from its sign-in screen.
  if (request.mode === 'navigate' && url.href !== scoped('privacy.html')) {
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
    console.error('Could not take the shared file', error);
  }
  return Response.redirect(scoped('./?shared=1'), 303);
}
