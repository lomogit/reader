import type { SpeechPause } from './speech';

/**
 * Where the reader stopped in a book. This is the unit that gets synchronised:
 * the CFI points into the text itself, so it means the same place on a phone
 * and on a monitor, whatever the page size.
 */
export interface ReadingPosition {
  cfi: string;
  /** Progress through the whole book, 0..1; a fallback and what the library shows. */
  fraction: number;
  /** Milliseconds since the epoch, taken when the reader moved. */
  updatedAt: number;
  /** The device that wrote it, so the other one can say "continue from the phone". */
  deviceId: string;
}

export interface BookRecord {
  /** SHA-256 of the file: the same file is the same book on every device. */
  id: string;
  title: string;
  author: string;
  fileName: string;
  size: number;
  addedAt: number;
  cover?: Blob;
}

export type Theme = 'auto' | 'light' | 'sepia' | 'green' | 'dark' | 'black' | 'custom';
export type Flow = 'paginated' | 'scrolled';
/** 'book' keeps the book's own; a user font is 'user:' and its id. */
export type FontFamily = 'book' | 'serif' | 'sans' | `user:${string}`;
export type TextAlign = 'book' | 'start' | 'justify';
export type Paragraphs = 'book' | 'indent' | 'spaced';

export interface ReaderSettings {
  /** Percent of the book's own font size. */
  fontSize: number;
  fontFamily: FontFamily;
  /** Multiple of the font size. */
  lineHeight: number;
  textAlign: TextAlign;
  hyphens: boolean;
  paragraphs: Paragraphs;
  /** Space on either side of the text, percent of the window's width. */
  sideMargin: number;
  /** Space above and below the text, in CSS pixels. */
  edgeMargin: number;
  /** Pages side by side on a wide screen. */
  columns: 1 | 2;
  theme: Theme;
  /** Colours of the 'custom' theme. */
  background: string;
  color: string;
  flow: Flow;
  /** In pages mode, a tap nearer the left edge turns back, nearer the right one forward. */
  tapToTurn: boolean;
  /** Pages slide instead of jumping. */
  animated: boolean;
  /** In the Android app, a swipe up or down makes the screen brighter or dimmer. */
  brightnessSwipe: boolean;
  /** Reading aloud: the voice chosen for each language, by the language's base code ('uk'). */
  speechVoices: Record<string, string>;
  /** 1 is the voice's usual speed. */
  speechRate: number;
  /** 1 is the voice's usual pitch. */
  speechPitch: number;
  speechPause: SpeechPause;
  /** Dialogue said a little higher than the narration. */
  speechDialogue: boolean;
}
