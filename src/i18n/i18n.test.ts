import { describe, expect, it } from 'vitest';
import { LANGUAGES, pickLanguage } from './index';
import { en, type Messages } from './en';

const files = import.meta.glob<Record<string, Messages>>(['./*.ts', '!./index.ts', '!./*.test.ts'], { eager: true });

/** Every dictionary file, by language code; a file without its export fails the first test. */
const dictionaries = new Map<string, Messages>();
const filesWithoutExport: string[] = [];
for (const [path, module] of Object.entries(files)) {
  const code = path.slice(2, -3);
  const dictionary = module[code];
  if (dictionary) dictionaries.set(code, dictionary);
  else filesWithoutExport.push(path);
}

/** Every key path of a dictionary, with the kind of value at it. */
function shape(value: unknown, path = ''): string[] {
  if (value && typeof value === 'object') {
    return Object.entries(value).flatMap(([key, inner]) => shape(inner, path ? `${path}.${key}` : key));
  }
  return [`${path}:${typeof value}`];
}

describe('dictionaries', () => {
  it('exist for every offered language, and every file is offered', () => {
    const offered = LANGUAGES.map((language) => language.code).sort();
    expect(filesWithoutExport).toEqual([]);
    expect([...dictionaries.keys()].sort()).toEqual(offered);
  });

  it('have the same keys as English, and no empty text', () => {
    for (const [code, dictionary] of dictionaries) {
      expect(shape(dictionary), code).toEqual(shape(en));
      const strings = JSON.stringify(dictionary, (_key, value: unknown) => value);
      expect(strings, code).not.toContain('""');
    }
  });

  it('fill in every function and keep the placeholders', () => {
    for (const [code, d] of dictionaries) {
      expect(d.reader.offer, code).toContain('{percent}');
      expect(d.reader.offer, code).toContain('{when}');
      expect(d.library.openFailed('X.epub'), code).toContain('X.epub');
      expect(d.library.progress(34), code).toContain('34');
      expect(d.sync.status.synced('WHEN'), code).toContain('WHEN');
      expect(d.pwa.updateReady, code).toBeTruthy();
      expect(() => new Intl.DateTimeFormat(d.locale), code).not.toThrow();
    }
  });

  it('offer no Russian', () => {
    expect(LANGUAGES.map((language) => language.code)).not.toContain('ru');
    expect(dictionaries.has('ru')).toBe(false);
  });
});

describe('pickLanguage', () => {
  it('takes the first preferred language the app has', () => {
    expect(pickLanguage(['de-AT', 'en-US'])).toBe('de');
    expect(pickLanguage(['ja-JP', 'pl-PL', 'en'])).toBe('pl');
    expect(pickLanguage(['EN-gb'])).toBe('en');
    expect(pickLanguage(['be-BY'])).toBe('be');
  });

  it('understands Norwegian under its other codes', () => {
    expect(pickLanguage(['no'])).toBe('nb');
    expect(pickLanguage(['nn-NO'])).toBe('nb');
  });

  it('falls back to English', () => {
    expect(pickLanguage(['ja-JP'])).toBe('en');
    expect(pickLanguage([])).toBe('en');
  });

  it('gives a Russian browser Ukrainian', () => {
    expect(pickLanguage(['ru-RU'])).toBe('uk');
    expect(pickLanguage(['ru', 'ja'])).toBe('uk');
  });
});
