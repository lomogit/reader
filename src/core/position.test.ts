import { describe, expect, it } from 'vitest';
import { newerPosition, shouldOfferRemote } from './position';
import type { ReadingPosition } from './types';

const at = (updatedAt: number, cfi = 'epubcfi(/6/4!/4/2)', deviceId = 'phone'): ReadingPosition => ({
  cfi,
  fraction: 0.5,
  updatedAt,
  deviceId,
});

describe('newerPosition', () => {
  it('keeps whichever side exists', () => {
    expect(newerPosition(undefined, undefined)).toBeUndefined();
    expect(newerPosition(at(1), undefined)).toEqual(at(1));
    expect(newerPosition(undefined, at(1))).toEqual(at(1));
  });

  it('takes the later record', () => {
    expect(newerPosition(at(1, 'a'), at(2, 'b'))?.cfi).toBe('b');
    expect(newerPosition(at(3, 'a'), at(2, 'b'))?.cfi).toBe('a');
  });

  it('keeps the local record on a tie', () => {
    expect(newerPosition(at(2, 'a'), at(2, 'b'))?.cfi).toBe('a');
  });
});

describe('shouldOfferRemote', () => {
  it('ignores a missing remote and this device’s own record', () => {
    expect(shouldOfferRemote(at(1), undefined, 'pc')).toBe(false);
    expect(shouldOfferRemote(at(1, 'a', 'pc'), at(2, 'b', 'pc'), 'pc')).toBe(false);
  });

  it('offers a remote position when nothing is saved here', () => {
    expect(shouldOfferRemote(undefined, at(1), 'pc')).toBe(true);
  });

  it('offers only a newer, different place', () => {
    expect(shouldOfferRemote(at(1, 'a', 'pc'), at(2, 'b'), 'pc')).toBe(true);
    expect(shouldOfferRemote(at(3, 'a', 'pc'), at(2, 'b'), 'pc')).toBe(false);
    expect(shouldOfferRemote(at(1, 'a', 'pc'), at(2, 'a'), 'pc')).toBe(false);
  });
});
