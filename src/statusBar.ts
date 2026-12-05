import { Capacitor, SystemBars, SystemBarsStyle } from '@capacitor/core';
import type { Theme } from './core/types';

/**
 * The colour of the Android status bar's icons. Newer Android WebViews draw the page under
 * the status bar, and Capacitor then tells the page how tall the bar is (--safe-area-inset-top):
 * the icons must suit the reading theme. Older ones get a strip of the system's own colour
 * above the page instead, and the icons follow the system theme like that strip does.
 */

/** Dark means a dark page, so light icons; "auto" follows the phone's theme like the page does. */
const STYLE: Record<Theme, SystemBarsStyle> = {
  auto: SystemBarsStyle.Default,
  light: SystemBarsStyle.Light,
  sepia: SystemBarsStyle.Light,
  dark: SystemBarsStyle.Dark,
};

let theme: Theme = 'auto';
let applied: SystemBarsStyle | null = null;

function pageIsUnderStatusBar(): boolean {
  const top = getComputedStyle(document.documentElement).getPropertyValue('--safe-area-inset-top');
  return parseFloat(top) > 0;
}

function apply(): void {
  const style = pageIsUnderStatusBar() ? STYLE[theme] : SystemBarsStyle.Default;
  if (style === applied) return;
  applied = style;
  void SystemBars.setStyle({ style }).catch(() => {});
}

export function setStatusBarTheme(next: Theme): void {
  if (!Capacitor.isNativePlatform()) return;
  theme = next;
  apply();
}

/** Capacitor sets the insets on <html> whenever they change (rotation, a new page). */
export function initStatusBar(): void {
  if (!Capacitor.isNativePlatform()) return;
  new MutationObserver(apply).observe(document.documentElement, { attributes: true, attributeFilter: ['style'] });
}
