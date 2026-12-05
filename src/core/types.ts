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

export type Theme = 'auto' | 'light' | 'sepia' | 'dark';
export type Flow = 'paginated' | 'scrolled';

export interface ReaderSettings {
  /** Percent of the book's own font size. */
  fontSize: number;
  theme: Theme;
  flow: Flow;
}
