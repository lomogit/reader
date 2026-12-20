import { Capacitor, registerPlugin } from '@capacitor/core';
import { KeepAwake } from '@capacitor-community/keep-awake';

/**
 * The screen of the Android app: kept on while the reader reads, and as bright as
 * the reader's swipe up and down made it. The website leaves both to the device.
 */

/** After the last touch or page turn, the screen stays on this long; then the phone's own timeout counts. */
export const READING_AWAKE_MS = 3 * 60_000;
export const BRIGHTNESS_MIN = 0.01;
const BRIGHTNESS_KEY = 'reader.brightness';

const isAndroid = () => Capacitor.getPlatform() === 'android';

// ---------- Keeping the screen on ----------

/** Why the screen is kept on: reading, reading aloud. It sleeps once there is no reason left. */
const holds = new Set<string>();

export function holdAwake(reason: string, on: boolean): void {
  if (!isAndroid()) return;
  const before = holds.size > 0;
  if (on) holds.add(reason);
  else holds.delete(reason);
  const after = holds.size > 0;
  if (before !== after) void (after ? KeepAwake.keepAwake() : KeepAwake.allowSleep()).catch(() => undefined);
}

let readingTimer: ReturnType<typeof setTimeout> | undefined;

/** The reader did something: the screen stays on for the next three minutes. */
export function stillReading(): void {
  if (!isAndroid()) return;
  holdAwake('reading', true);
  clearTimeout(readingTimer);
  readingTimer = setTimeout(() => holdAwake('reading', false), READING_AWAKE_MS);
}

/** The book is closed: reading no longer keeps the screen on. */
export function stoppedReading(): void {
  clearTimeout(readingTimer);
  holdAwake('reading', false);
}

// ---------- Brightness ----------

interface ScreenBrightnessPlugin {
  /** 0 to 1: the window's brightness, or the phone's own when the app sets none. */
  get(): Promise<{ value: number }>;
  /** 0 to 1; a negative value gives the phone's own brightness back. */
  set(options: { value: number }): Promise<void>;
}

/** The plugin in android/app (ScreenBrightnessPlugin.java). */
const ScreenBrightness = registerPlugin<ScreenBrightnessPlugin>('ScreenBrightness');

export function canSetBrightness(): boolean {
  return isAndroid();
}

export function clampBrightness(value: number): number {
  return Math.min(1, Math.max(BRIGHTNESS_MIN, value));
}

/** The brightness the reader chose on this device, or null for the phone's own. */
export function storedBrightness(): number | null {
  const value = Number(localStorage.getItem(BRIGHTNESS_KEY));
  return localStorage.getItem(BRIGHTNESS_KEY) !== null && Number.isFinite(value) ? clampBrightness(value) : null;
}

export function storeBrightness(value: number | null): void {
  if (value === null) localStorage.removeItem(BRIGHTNESS_KEY);
  else localStorage.setItem(BRIGHTNESS_KEY, String(Math.round(value * 100) / 100));
}

export async function currentBrightness(): Promise<number> {
  if (!isAndroid()) return 1;
  try {
    return clampBrightness((await ScreenBrightness.get()).value);
  } catch {
    return 0.5;
  }
}

/**
 * Sets the window's brightness; null gives the phone's own back. A finger sends far more
 * values than the screen can take: while one is on its way, only the latest waits.
 */
let sending = false;
let waiting: number | undefined;

export function applyBrightness(value: number | null): void {
  if (!isAndroid()) return;
  waiting = value === null ? -1 : clampBrightness(value);
  if (sending) return;
  sending = true;
  void (async () => {
    while (waiting !== undefined) {
      const next = waiting;
      waiting = undefined;
      await ScreenBrightness.set({ value: next }).catch(() => undefined);
    }
    sending = false;
  })();
}
