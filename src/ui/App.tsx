import { useCallback, useEffect, useState } from 'react';
import { loadSettings, storeSettings, themeScheme } from '../core/settings';
import type { ReaderSettings } from '../core/types';
import { useI18n } from '../i18n';
import { usePwa } from '../pwa';
import { setStatusBarScheme } from '../statusBar';
import { Library } from './Library';
import { Reader } from './Reader';

export function App() {
  const [openBookId, setOpenBookId] = useState<string | null>(null);
  const [settings, setSettings] = useState<ReaderSettings>(loadSettings);

  const updateSettings = useCallback((change: Partial<ReaderSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...change };
      storeSettings(next);
      return next;
    });
  }, []);

  // The app's own colours follow the reading theme, so the page around the book matches it.
  const { theme, background, color } = settings;
  useEffect(() => {
    const root = document.documentElement;
    const scheme = themeScheme({ theme, background });
    root.dataset.theme = theme;
    root.dataset.scheme = scheme;
    // A style element of its own: Capacitor rewrites the style attribute of <html>.
    let custom = document.getElementById('custom-theme');
    if (!custom) {
      custom = document.createElement('style');
      custom.id = 'custom-theme';
      document.head.append(custom);
    }
    custom.textContent = `:root { --custom-bg: ${background}; --custom-text: ${color}; }`;
    setStatusBarScheme(scheme);
  }, [theme, background, color]);

  const { applyUpdate } = usePwa();
  const t = useI18n();

  return (
    <>
      {openBookId ? (
        <Reader
          bookId={openBookId}
          settings={settings}
          onSettingsChange={updateSettings}
          onClose={() => setOpenBookId(null)}
        />
      ) : (
        <Library onOpen={setOpenBookId} />
      )}
      {applyUpdate && (
        <div className="update" role="status">
          <span>{t.pwa.updateReady}</span>
          <button className="button button--primary" onClick={applyUpdate}>
            {t.pwa.update}
          </button>
        </div>
      )}
    </>
  );
}
