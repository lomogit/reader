import type { ReaderSettings } from './types';

const KEY = 'reader.settings';

export const DEFAULT_SETTINGS: ReaderSettings = { fontSize: 100, theme: 'auto', flow: 'paginated' };

export const FONT_SIZE_MIN = 70;
export const FONT_SIZE_MAX = 220;
export const FONT_SIZE_STEP = 10;

export function loadSettings(): ReaderSettings {
  try {
    const stored = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<ReaderSettings>;
    return { ...DEFAULT_SETTINGS, ...stored };
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function storeSettings(settings: ReaderSettings): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
}

/** Text colour per theme; the page background comes from the app around the book. */
const INK: Record<Exclude<ReaderSettings['theme'], 'auto'>, { scheme: string; color: string }> = {
  light: { scheme: 'light', color: '#1c1b1a' },
  sepia: { scheme: 'light', color: '#4a3b2a' },
  dark: { scheme: 'dark', color: '#d6d3cd' },
};

/** The stylesheet injected into every section of the book. */
export function bookCss(settings: ReaderSettings): string {
  const ink = settings.theme === 'auto' ? null : INK[settings.theme];
  return `
    @namespace epub "http://www.idpf.org/2007/ops";
    html {
      color-scheme: ${ink ? ink.scheme : 'light dark'};
      font-size: ${settings.fontSize}%;
      ${ink ? `color: ${ink.color};` : ''}
    }
    @media (prefers-color-scheme: dark) {
      a:link { color: lightblue; }
    }
    ${settings.theme === 'dark' ? 'a:link { color: lightblue; }' : ''}
    p, li, blockquote, dd {
      line-height: 1.5;
      hyphens: auto;
      -webkit-hyphens: auto;
      widows: 2;
    }
    pre { white-space: pre-wrap !important; }
    aside[epub|type~="endnote"],
    aside[epub|type~="footnote"],
    aside[epub|type~="note"],
    aside[epub|type~="rearnote"] { display: none; }
  `;
}
