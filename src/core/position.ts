import type { ReadingPosition } from './types';

/**
 * Which of two records of the same book to keep: the one written later.
 * Ties go to the local one, so a device never replaces its own position
 * with an identical-age copy from elsewhere.
 */
export function newerPosition(
  local: ReadingPosition | undefined,
  remote: ReadingPosition | undefined,
): ReadingPosition | undefined {
  if (!local) return remote;
  if (!remote) return local;
  return remote.updatedAt > local.updatedAt ? remote : local;
}

/**
 * Whether a position from another device should be offered to the reader
 * ("continue from where you stopped on the phone?") instead of applied silently:
 * it is newer, comes from elsewhere and is a different place.
 */
export function shouldOfferRemote(
  local: ReadingPosition | undefined,
  remote: ReadingPosition | undefined,
  thisDeviceId: string,
): boolean {
  if (!remote || remote.deviceId === thisDeviceId) return false;
  if (!local) return true;
  return remote.updatedAt > local.updatedAt && remote.cfi !== local.cfi;
}
