import type { FoliateBook, TocItem } from 'foliate-js/view.js';
import { describe, expect, it } from 'vitest';
import { headingLabel, isBrokenToc, repairToc } from './toc';

const toc = (...labels: string[]): TocItem[] => labels.map((label, i) => ({ label, href: `s${i}.html` }));

/** Sections whose documents hold just the given headings, findable by their ids. */
function book(headings: string[][], contents: TocItem[] | null): FoliateBook {
  const sections = headings.map((list, index) => ({
    id: `s${index}.html`,
    createDocument: () =>
      ({ querySelectorAll: () => list.map((text) => ({ textContent: text })) }) as unknown as Document,
  }));
  return {
    sections,
    toc: contents,
    resolveHref: (href: string) => ({ index: sections.findIndex((section) => section.id === href) }),
  };
}

describe('isBrokenToc', () => {
  it('sees contents made of note markers and stray letters', () => {
    expect(isBrokenToc(toc('[1]', 'і[11]', '[24]', 'D', '6', 'ПРОЛОГ'))).toBe(true);
    expect(isBrokenToc(toc('[35] 5', '[36] П', 'Розділ 1'))).toBe(true);
  });

  it('keeps real contents, short names included', () => {
    expect(isBrokenToc(toc('ПРОЛОГ', 'ФЕЛІКС х НЕРА', 'РОННА', 'Я', 'ЕЛАНДОН'))).toBe(false);
    expect(isBrokenToc([{ label: 'Частина 1', href: 'a', subitems: toc('Розділ 1', 'Розділ 2') }])).toBe(false);
  });

  it('treats no contents as something to build', () => {
    expect(isBrokenToc([])).toBe(true);
    expect(isBrokenToc(null)).toBe(true);
  });
});

describe('headingLabel', () => {
  it('keeps chapter names and tidies their spacing', () => {
    expect(headingLabel('  ҐОРАН\n ЗАГАРІЯ ')).toBe('ҐОРАН ЗАГАРІЯ');
    expect(headingLabel('2. Початок')).toBe('2. Початок');
    expect(headingLabel('Deep Space Habitat')).toBe('Deep Space Habitat');
  });

  it('drops debris from text recognition', () => {
    expect(headingLabel('■І')).toBeNull();
    expect(headingLabel('-------є-------')).toBeNull();
    expect(headingLabel('члені..')).toBeNull();
    expect(headingLabel('')).toBeNull();
  });
});

describe('repairToc', () => {
  it('builds the contents from the first real heading of each section', async () => {
    const b = book([[], ['■І', 'ПРОЛОГ'], ['КРОУДЕР', 'Станція'], ['члені..'], ['РОННА']], toc('[1]', 'і[11]', '[24]'));
    expect(await repairToc(b)).toBe(true);
    expect(b.toc).toEqual([
      { label: 'ПРОЛОГ', href: 's1.html' },
      { label: 'КРОУДЕР', href: 's2.html' },
      { label: 'РОННА', href: 's4.html' },
    ]);
  });

  it('leaves good contents alone', async () => {
    const good = toc('Пролог', 'Розділ 1');
    const b = book([['Інше'], ['Ще']], good);
    expect(await repairToc(b)).toBe(false);
    expect(b.toc).toBe(good);
  });

  it('keeps the old list when the headings give too little', async () => {
    const bad = toc('[1]', '[2]');
    const b = book([['РОННА'], []], bad);
    expect(await repairToc(b)).toBe(false);
    expect(b.toc).toBe(bad);
  });
});
