import { describe, expect, it } from 'vitest';
import { bookPage } from './pages';

describe('bookPage', () => {
  it('counts exactly when every chapter has been laid out', () => {
    const sizes = [100, 5000, 5000];
    expect(bookPage(sizes, { 0: 1, 1: 10, 2: 12 }, 1, 4)).toEqual({ current: 5, total: 23, estimated: false });
    expect(bookPage(sizes, { 0: 1, 1: 10, 2: 12 }, 0, 1)).toEqual({ current: 1, total: 23, estimated: false });
  });

  it('estimates unseen chapters from their length at the measured rate', () => {
    // 10 screens for 5000 bytes: 500 bytes a screen, so 20000 bytes is about 40.
    const page = bookPage([5000, 20000], { 0: 10 }, 0, 3);
    expect(page).toEqual({ current: 3, total: 50, estimated: true });
  });

  it('does not take the rate from a cover page', () => {
    // The cover is one screen for 100 bytes; the chapter gives the real rate.
    const page = bookPage([100, 5000, 20000], { 0: 1, 1: 10 }, 1, 1);
    expect(page.total).toBe(1 + 10 + 40);
    expect(page.current).toBe(2);
  });

  it('uses short chapters when nothing longer has been seen', () => {
    expect(bookPage([1000, 1000], { 0: 2 }, 0, 1).total).toBe(4);
  });

  it('skips sections outside the reading order and gives at least a page to tiny ones', () => {
    expect(bookPage([0, 5000, 10], { 1: 10 }, 1, 10)).toEqual({ current: 10, total: 11, estimated: true });
  });

  it('never shows a page past the total', () => {
    const page = bookPage([5000], {}, 0, 7);
    expect(page.current).toBe(7);
    expect(page.total).toBeGreaterThanOrEqual(7);
  });
});
