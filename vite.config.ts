import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// The version in package.json, shown in the library header; every commit raises it.
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

/**
 * Emits sw.js next to the build, with the list of every file in it, so the
 * installed app opens without a network. The service worker's own content
 * changes with any file, which is how the browser learns of a new version.
 */
function serviceWorker(): Plugin {
  return {
    name: 'reader-service-worker',
    apply: 'build',
    // After Vite's own plugins, so index.html is already in the bundle.
    enforce: 'post',
    generateBundle(_options, bundle) {
      if (!bundle['index.html']) this.error('index.html is not in the build yet: the service worker could not open the app offline');
      const publicFiles = readdirSync(new URL('./public', import.meta.url));
      const files = [...new Set([...Object.keys(bundle), ...publicFiles])]
        .filter((file) => !file.endsWith('.map') && file !== 'sw.js')
        .sort();
      const template = readFileSync(new URL('./src/service-worker.js', import.meta.url), 'utf8');
      // The worker's own code counts too: a change to it alone is a new version with its own cache.
      const hash = createHash('sha256').update(template);
      for (const file of files) {
        const chunk = bundle[file];
        if (chunk?.type === 'chunk') hash.update(chunk.code);
        else if (chunk?.type === 'asset') hash.update(chunk.source);
        else hash.update(readFileSync(new URL(`./public/${file}`, import.meta.url)));
      }
      const source = template
        .replace('__VERSION__', JSON.stringify(`${version}-${hash.digest('hex').slice(0, 12)}`))
        .replace('__PRECACHE__', JSON.stringify(files));
      this.emitFile({ type: 'asset', fileName: 'sw.js', source });
    },
  };
}

export default defineConfig({
  // Relative paths: the same build works at a site's root and in a subfolder (GitHub Pages).
  base: './',
  plugins: [react(), serviceWorker()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  server: { port: 5183 },
  preview: { port: 4183 },
  test: { include: ['src/**/*.test.ts', 'server/**/*.test.ts'], environment: 'node' },
});
