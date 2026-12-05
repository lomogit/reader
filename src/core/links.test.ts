import { describe, expect, it } from 'vitest';
import { markerAtStart, markerOfLink } from './links';

describe('markerOfLink', () => {
  it('reads the number on a note link', () => {
    expect(markerOfLink('[23]')).toBe('23');
    expect(markerOfLink('23')).toBe('23');
    expect(markerOfLink('(7)')).toBe('7');
    expect(markerOfLink('*')).toBe('*');
  });

  it('ignores letters a conversion pulled into the link', () => {
    expect(markerOfLink('в[3]  ')).toBe('3');
    expect(markerOfLink('T[4]')).toBe('4');
    expect(markerOfLink('[13].')).toBe('13');
  });

  it('finds none in ordinary words', () => {
    expect(markerOfLink('chapter 3')).toBeNull();
    expect(markerOfLink('Кісанґані')).toBeNull();
  });
});

describe('markerAtStart', () => {
  it('reads the number a note starts with', () => {
    expect(markerAtStart('[23] Кісанґані — місто')).toBe('23');
    expect(markerAtStart('  (5) Note')).toBe('5');
    expect(markerAtStart('12. A note')).toBe('12');
    expect(markerAtStart('[*] A note')).toBe('*');
  });

  it('tells a note number from text that begins with a number', () => {
    expect(markerAtStart('НОМЕР ПОДІЇ — 01;')).toBeNull();
    expect(markerAtStart('1 вузол = 1 морська миля')).toBeNull();
    expect(markerAtStart('2141 рік.')).toBeNull();
    expect(markerAtStart('[23]')).toBe('23');
  });
});
