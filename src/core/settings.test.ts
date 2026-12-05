import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, USER_FONT_FAMILY, bookCss, layoutKey, normalizeSettings, rendererAttributes, themeScheme } from './settings';
import { fontName } from './fonts';

describe('normalizeSettings', () => {
  it('fills in what older versions did not store', () => {
    expect(normalizeSettings({ fontSize: 130, theme: 'sepia', flow: 'scrolled' })).toEqual({
      ...DEFAULT_SETTINGS,
      fontSize: 130,
      theme: 'sepia',
      flow: 'scrolled',
    });
  });

  it('drops values it does not know and keeps numbers in range', () => {
    const settings = normalizeSettings({
      fontSize: 999,
      lineHeight: 0.2,
      theme: 'neon',
      fontFamily: 'Comic Sans',
      textAlign: 'center',
      sideMargin: 8,
      edgeMargin: 1000,
      columns: 3,
      background: 'red',
      hyphens: 'yes',
    });
    expect(settings.fontSize).toBe(220);
    expect(settings.lineHeight).toBe(1);
    expect(settings.theme).toBe('auto');
    expect(settings.fontFamily).toBe('book');
    expect(settings.textAlign).toBe('book');
    expect(settings.sideMargin).toBe(7);
    expect(settings.edgeMargin).toBe(64);
    expect(settings.columns).toBe(2);
    expect(settings.background).toBe(DEFAULT_SETTINGS.background);
    expect(settings.hyphens).toBe(true);
  });

  it('keeps a user font', () => {
    expect(normalizeSettings({ fontFamily: 'user:abc-1' }).fontFamily).toBe('user:abc-1');
  });

  it('survives anything stored', () => {
    expect(normalizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(normalizeSettings('text')).toEqual(DEFAULT_SETTINGS);
  });
});

describe('themeScheme', () => {
  it('tells a dark custom background from a light one', () => {
    expect(themeScheme({ theme: 'custom', background: '#101820' })).toBe('dark');
    expect(themeScheme({ theme: 'custom', background: '#f6f1e7' })).toBe('light');
    expect(themeScheme({ theme: 'black', background: '#ffffff' })).toBe('dark');
    expect(themeScheme({ theme: 'auto', background: '#000000' })).toBe('auto');
  });
});

describe('bookCss', () => {
  it('keeps the book’s font and alignment by default', () => {
    const css = bookCss(DEFAULT_SETTINGS);
    expect(css).not.toContain('font-family');
    expect(css).not.toContain('text-align');
    expect(css).toContain('line-height: 1.5 !important');
    expect(css.trimStart().startsWith('@namespace')).toBe(true);
  });

  it('overrides the font, spacing and alignment when chosen', () => {
    const css = bookCss({
      ...DEFAULT_SETTINGS,
      fontFamily: 'serif',
      lineHeight: 1.8,
      textAlign: 'justify',
      hyphens: false,
      paragraphs: 'indent',
    });
    expect(css).toMatch(/font-family: Georgia[^;]*!important/);
    expect(css).toContain('line-height: 1.8 !important');
    expect(css).toContain('text-align: justify !important');
    expect(css).toContain('hyphens: manual !important');
    expect(css).toContain('text-indent: 1.5em !important');
  });

  it('declares a user font after @namespace, and only once it is loaded', () => {
    const settings = { ...DEFAULT_SETTINGS, fontFamily: 'user:x' as const };
    expect(bookCss(settings)).not.toContain('font-family');
    const css = bookCss(settings, 'blob:http://localhost/1');
    expect(css.indexOf('@namespace')).toBeLessThan(css.indexOf('@font-face'));
    expect(css).toContain('src: url("blob:http://localhost/1")');
    expect(css).toContain(`font-family: '${USER_FONT_FAMILY}'`);
  });

  it('colours the text of a custom theme', () => {
    const css = bookCss({ ...DEFAULT_SETTINGS, theme: 'custom', color: '#e0e0e0', background: '#202020' });
    expect(css).toContain('color: #e0e0e0');
    expect(css).toContain('color-scheme: dark');
  });
});

describe('layout', () => {
  it('counts pages afresh when the text changes size, not its colour', () => {
    const base = layoutKey(DEFAULT_SETTINGS);
    expect(layoutKey({ ...DEFAULT_SETTINGS, theme: 'dark', background: '#000000' })).toBe(base);
    expect(layoutKey({ ...DEFAULT_SETTINGS, lineHeight: 2 })).not.toBe(base);
    expect(layoutKey({ ...DEFAULT_SETTINGS, fontFamily: 'sans' })).not.toBe(base);
  });

  it('passes the margins and columns to the renderer', () => {
    expect(rendererAttributes({ ...DEFAULT_SETTINGS, sideMargin: 3, edgeMargin: 16, columns: 1 })).toEqual({
      flow: 'paginated',
      animated: '',
      gap: '3%',
      margin: '16px',
      'max-column-count': '1',
    });
  });
});

describe('fontName', () => {
  it('reads a name from the file', () => {
    expect(fontName('Literata-Regular.ttf')).toBe('Literata Regular');
    expect(fontName('PT_Serif.woff2')).toBe('PT Serif');
  });
});
