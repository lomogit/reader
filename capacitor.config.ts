import type { CapacitorConfig } from '@capacitor/cli';

// The Android app: the same build as the site (dist/), packed into the APK so it
// works with no network and no site. `pnpm android` builds and copies it in.
const config: CapacitorConfig = {
  appId: 'io.github.lomogit.reader',
  // The name under the icon on the phone: Latin letters, so anyone can read it.
  appName: 'Reader',
  webDir: 'dist',
  android: {
    // Books are opened from local files and synced over HTTPS only.
    allowMixedContent: false,
  },
};

export default config;
