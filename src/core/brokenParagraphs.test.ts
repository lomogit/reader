import { describe, expect, it } from 'vitest';
import { JOIN_ATTRIBUTE, JOIN_CSS, continues } from './brokenParagraphs';
import { DEFAULT_SETTINGS, bookCss } from './settings';

describe('continues', () => {
  it('joins a paragraph broken mid-sentence', () => {
    expect(continues('після зафіксованого на станції Амундсена-Скотта нейтринного', 'спалаху')).toBe(true);
    expect(continues('Центральна Африка 3 год 43 хв', 'після зафіксованого')).toBe(true);
    expect(continues('масивних частинок,', 'які би прояснили')).toBe(true);
    expect(continues('у травні 2132', 'року')).toBe(true);
  });

  it('keeps paragraphs that end a sentence or start a new one', () => {
    expect(continues('Вона розвернулася й закрокувала до житлових будівель.', 'джерело')).toBe(false);
    expect(continues('Літак почав вирівнюватися', 'Коли за мить')).toBe(false);
    expect(continues('скинувся Ердем', '— Виходимо?')).toBe(false);
    expect(continues('Ти коли-небудь бачив таке?!', 'хмари')).toBe(false);
    expect(continues('', 'спалаху')).toBe(false);
  });
});

describe('the joining stylesheet', () => {
  it('is part of every book’s styles', () => {
    expect(bookCss(DEFAULT_SETTINGS)).toContain(JOIN_CSS.trim().split('\n')[0]?.trim());
    expect(JOIN_CSS).toContain(`p[${JOIN_ATTRIBUTE}]`);
  });
});
