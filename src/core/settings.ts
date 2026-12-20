import { JOIN_CSS } from './brokenParagraphs';
import { SPEECH_HIGHLIGHT, SPEECH_PAUSES, SPEECH_PITCH_MAX,SPEECH_PITCH_MIN, SPEECH_RATE_MAX, SPEECH_RATE_MIN } from './speech';
import type { Flow, FontFamily, Paragraphs, ReaderSettings, TextAlign, Theme } from './types';

const KEY = 'reader.settings';

export const DEFAULT_SETTINGS: ReaderSettings = {
  fontSize: 100,
  fontFamily: 'book',
  lineHeight: 1.5,
  textAlign: 'book',
  hyphens: true,
  paragraphs: 'book',
  sideMargin: 7,
  edgeMargin: 48,
  columns: 2,
  theme: 'auto',
  background: '#f6f1e7',
  color: '#2b2a28',
  flow: 'paginated',
  tapToTurn: true,
  animated: true,
  brightnessSwipe: true,
  speechVoices: {},
  speechRate: 1,
  speechPitch: 1,
  speechPause: 'normal',
  speechDialogue: true,
};

export const FONT_SIZE_MIN = 70;
export const FONT_SIZE_MAX = 220;
export const FONT_SIZE_STEP = 10;

export const LINE_HEIGHT_MIN = 1;
export const LINE_HEIGHT_MAX = 2.4;
export const LINE_HEIGHT_STEP = 0.1;

/** The steps offered for the margins; the stored value is always one of them. */
export const SIDE_MARGINS = [1, 3, 5, 7, 10, 14, 18] as const;
export const EDGE_MARGINS = [8, 16, 24, 32, 48, 64] as const;

export const THEMES: readonly Theme[] = ['auto', 'light', 'sepia', 'green', 'dark', 'black', 'custom'];
export const TEXT_ALIGNS: readonly TextAlign[] = ['book', 'start', 'justify'];
export const PARAGRAPHS: readonly Paragraphs[] = ['book', 'indent', 'spaced'];
const FLOWS: readonly Flow[] = ['paginated', 'scrolled'];

const HEX = /^#[0-9a-f]{6}$/i;

function oneOf<T>(allowed: readonly T[], value: unknown, fallback: T): T {
  return allowed.includes(value as T) ? (value as T) : fallback;
}

function clamp(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

/** The step nearest to the value. */
function nearest(steps: readonly number[], value: unknown, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return steps.reduce((best, step) => (Math.abs(step - value) < Math.abs(best - value) ? step : best));
}

function isFontFamily(value: unknown): value is FontFamily {
  return value === 'book' || value === 'serif' || value === 'sans' || (typeof value === 'string' && /^user:\S+$/.test(value));
}

const tenths = (value: number) => Math.round(value * 10) / 10;

/** Language → voice id, keeping only well-formed pairs. */
function voiceChoices(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object') return {};
  return Object.fromEntries(
    Object.entries(value).filter(([lang, id]) => /^[a-z]{2,3}$/.test(lang) && typeof id === 'string' && id.length > 0),
  );
}

/** Settings as stored by any version of the app, or by hand, made whole and valid. */
export function normalizeSettings(stored: unknown): ReaderSettings {
  const s = (stored && typeof stored === 'object' ? stored : {}) as Partial<Record<keyof ReaderSettings, unknown>>;
  const d = DEFAULT_SETTINGS;
  return {
    fontSize: Math.round(clamp(s.fontSize, FONT_SIZE_MIN, FONT_SIZE_MAX, d.fontSize)),
    fontFamily: isFontFamily(s.fontFamily) ? s.fontFamily : d.fontFamily,
    lineHeight: Math.round(clamp(s.lineHeight, LINE_HEIGHT_MIN, LINE_HEIGHT_MAX, d.lineHeight) * 10) / 10,
    textAlign: oneOf(TEXT_ALIGNS, s.textAlign, d.textAlign),
    hyphens: typeof s.hyphens === 'boolean' ? s.hyphens : d.hyphens,
    paragraphs: oneOf(PARAGRAPHS, s.paragraphs, d.paragraphs),
    sideMargin: nearest(SIDE_MARGINS, s.sideMargin, d.sideMargin),
    edgeMargin: nearest(EDGE_MARGINS, s.edgeMargin, d.edgeMargin),
    columns: s.columns === 1 ? 1 : 2,
    theme: oneOf(THEMES, s.theme, d.theme),
    background: typeof s.background === 'string' && HEX.test(s.background) ? s.background : d.background,
    color: typeof s.color === 'string' && HEX.test(s.color) ? s.color : d.color,
    flow: oneOf(FLOWS, s.flow, d.flow),
    tapToTurn: typeof s.tapToTurn === 'boolean' ? s.tapToTurn : d.tapToTurn,
    animated: typeof s.animated === 'boolean' ? s.animated : d.animated,
    brightnessSwipe: typeof s.brightnessSwipe === 'boolean' ? s.brightnessSwipe : d.brightnessSwipe,
    speechVoices: voiceChoices(s.speechVoices),
    speechRate: tenths(clamp(s.speechRate, SPEECH_RATE_MIN, SPEECH_RATE_MAX, d.speechRate)),
    speechPitch: tenths(clamp(s.speechPitch, SPEECH_PITCH_MIN, SPEECH_PITCH_MAX, d.speechPitch)),
    speechPause: oneOf(SPEECH_PAUSES, s.speechPause, d.speechPause),
    speechDialogue: typeof s.speechDialogue === 'boolean' ? s.speechDialogue : d.speechDialogue,
  };
}

export function loadSettings(): ReaderSettings {
  try {
    return normalizeSettings(JSON.parse(localStorage.getItem(KEY) ?? '{}'));
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function storeSettings(settings: ReaderSettings): void {
  localStorage.setItem(KEY, JSON.stringify(settings));
}

/** Everything that changes how much text fits on a screen; the colours don't. */
export function layoutKey(settings: ReaderSettings): string {
  const { fontSize, fontFamily, lineHeight, textAlign, hyphens, paragraphs, sideMargin, edgeMargin, columns, flow } =
    settings;
  return [flow, fontSize, fontFamily, lineHeight, textAlign, hyphens, paragraphs, sideMargin, edgeMargin, columns].join(
    '|',
  );
}

/** The renderer's own attributes; null means the attribute is removed. */
export function rendererAttributes(settings: ReaderSettings): Record<string, string | null> {
  return {
    flow: settings.flow,
    animated: settings.animated ? '' : null,
    gap: `${settings.sideMargin}%`,
    margin: `${settings.edgeMargin}px`,
    'max-column-count': String(settings.columns),
  };
}

/** Relative luminance of a #rrggbb colour, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const channel = (i: number) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** Whether the page is light or dark; 'auto' follows the system. */
export function themeScheme(settings: Pick<ReaderSettings, 'theme' | 'background'>): 'auto' | 'light' | 'dark' {
  switch (settings.theme) {
    case 'auto':
      return 'auto';
    case 'dark':
    case 'black':
      return 'dark';
    case 'custom':
      return luminance(settings.background) < 0.18 ? 'dark' : 'light';
    default:
      return 'light';
  }
}

/** Text colour per theme; the page background comes from the app around the book. */
const INK: Record<Exclude<Theme, 'auto' | 'custom'>, string> = {
  light: '#1c1b1a',
  sepia: '#4a3b2a',
  green: '#233021',
  dark: '#d6d3cd',
  black: '#b9b5ae',
};

const FONTS: Record<'serif' | 'sans', string> = {
  serif: `Georgia, 'Noto Serif', 'Droid Serif', 'Times New Roman', serif`,
  sans: `system-ui, Roboto, 'Segoe UI', 'Noto Sans', 'Helvetica Neue', Arial, sans-serif`,
};

/** The family name a user font is declared under inside the book. */
export const USER_FONT_FAMILY = 'Reader User Font';

/**
 * The stylesheet injected into every section of the book. It comes after the book's own,
 * so it wins where both style the same elements; `!important` is for what the reader
 * chose to override (a font, the spacing), which must win over the book's classes too.
 *
 * @param userFontUrl where the chosen user font's file is, if one is chosen and loaded
 */
export function bookCss(settings: ReaderSettings, userFontUrl?: string): string {
  const scheme = themeScheme(settings);
  const ink = settings.theme === 'auto' ? null : settings.theme === 'custom' ? settings.color : INK[settings.theme];
  const text = 'p, li, blockquote, dd, dt';
  const rules: string[] = [
    '@namespace epub "http://www.idpf.org/2007/ops";',
    `html {
      color-scheme: ${scheme === 'auto' ? 'light dark' : scheme};
      font-size: ${settings.fontSize}%;
      ${ink ? `color: ${ink};` : ''}
    }`,
    scheme === 'auto'
      ? '@media (prefers-color-scheme: dark) { a:link { color: lightblue; } }'
      : scheme === 'dark'
        ? 'a:link { color: lightblue; }'
        : '',
    `${text}, body, div { line-height: ${settings.lineHeight} !important; }`,
    `${text} {
      hyphens: ${settings.hyphens ? 'auto' : 'manual'} !important;
      -webkit-hyphens: ${settings.hyphens ? 'auto' : 'manual'} !important;
      widows: 2;
    }`,
    'pre { white-space: pre-wrap !important; }',
    JOIN_CSS,
    // The sentence being read aloud (src/speech/readAloud.ts); readable on light and dark pages.
    `::highlight(${SPEECH_HIGHLIGHT}) { background-color: rgba(255, 193, 7, 0.38); color: inherit; }`,
    `aside[epub|type~="endnote"],
    aside[epub|type~="footnote"],
    aside[epub|type~="note"],
    aside[epub|type~="rearnote"] { display: none; }`,
  ];

  const family =
    settings.fontFamily === 'book'
      ? null
      : settings.fontFamily === 'serif' || settings.fontFamily === 'sans'
        ? FONTS[settings.fontFamily]
        : userFontUrl
          ? `'${USER_FONT_FAMILY}', ${FONTS.serif}`
          : null;
  if (family) {
    if (family.startsWith(`'${USER_FONT_FAMILY}'`)) {
      // After @namespace, which must come first.
      rules.splice(1, 0, `@font-face { font-family: '${USER_FONT_FAMILY}'; src: url("${userFontUrl}"); }`);
    }
    // Code keeps its fixed-width font.
    rules.push(`body, body *:not(pre):not(code):not(kbd):not(samp):not(tt) { font-family: ${family} !important; }`);
  }

  if (settings.textAlign !== 'book') {
    // The body too: paragraphs joined back together (see brokenParagraphs) are aligned by it.
    rules.push(`body, ${text} { text-align: ${settings.textAlign} !important; }`);
  }

  if (settings.paragraphs === 'indent') {
    rules.push('p { text-indent: 1.5em !important; margin-top: 0 !important; margin-bottom: 0 !important; }');
    rules.push('p[data-reader-join="first"]::before { width: 1.5em !important; }');
  } else if (settings.paragraphs === 'spaced') {
    rules.push('p { text-indent: 0 !important; margin-top: 0 !important; margin-bottom: 0.8em !important; }');
    rules.push('p[data-reader-join="first"]::before { width: 0 !important; }');
  }

  return rules.filter(Boolean).join('\n');
}
