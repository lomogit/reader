// Minimal types for the parts of foliate-js this app uses; the library ships none.
declare module 'foliate-js/view.js' {
  export type LanguageMap = string | Record<string, string>;
  export type Contributor = string | { name?: LanguageMap };

  export interface TocItem {
    label: string;
    href: string;
    subitems?: TocItem[] | null;
  }

  export interface Section {
    /** EPUB: the section's path in the book, which links and the contents use. */
    id?: string | number;
    /** Length in bytes; with `linear` 'no' the section is outside the reading order. */
    size?: number;
    linear?: string;
    /** The section as a document of its own; EPUB, FB2 and MOBI have it, comics do not. */
    createDocument?: () => Promise<Document> | Document;
    /** EPUB: a link inside the section as a path inside the book. */
    resolveHref?: (href: string) => string;
  }

  export interface Landmark {
    href?: string | null;
    type?: string[] | null;
  }

  export interface FoliateBook {
    metadata?: {
      title?: LanguageMap;
      author?: Contributor | Contributor[];
      language?: string | string[];
    };
    toc?: TocItem[] | null;
    /** EPUB: the book's own signposts, such as where its cover page is. */
    landmarks?: Landmark[] | null;
    dir?: string;
    sections: Section[];
    getCover?: () => Promise<Blob | null> | Blob | null;
    /** The section a link points to, and how to find the named place in it. */
    resolveHref?: (href: string) => ResolvedHref | null | Promise<ResolvedHref | null>;
    /** EPUB: a file inside the book, by its path. */
    loadBlob?: (path: string) => Promise<Blob | null | undefined>;
    resources?: { getItemByHref?: (href: string) => { mediaType?: string } | undefined };
  }

  export interface ResolvedHref {
    index: number;
    /** The named place in the section's document: an element, or 0 for its start. */
    anchor?: (doc: Document) => Element | Range | number | null | undefined;
  }

  export interface RelocateDetail {
    /** Progress through the whole book, 0..1. */
    fraction?: number;
    cfi: string;
    tocItem?: TocItem | null;
    /** The section on screen. */
    section?: { current: number; total: number };
    /** The text on screen. */
    range?: Range;
  }

  /** A link inside the book was clicked; cancel the event to stop foliate following it. */
  export interface LinkDetail {
    a: HTMLAnchorElement;
    href: string;
  }

  export interface Renderer extends HTMLElement {
    setStyles?: (css: string) => void;
    /** The sections laid out now, each a document of its own. */
    getContents(): { doc: Document; index: number }[];
    nextSection(): Promise<void>;
    /** Shows the page with this place on it. */
    scrollToAnchor(anchor: Range | Element | number, select?: boolean): Promise<void>;
    /** Paginated mode: the screen within the section, 1-based. */
    page?: number;
    /** Paginated mode: the section's screens plus one blank on either side. */
    pages?: number;
  }

  export class View extends HTMLElement {
    book: FoliateBook;
    renderer: Renderer;
    lastLocation?: RelocateDetail;
    open(book: Blob | string | FoliateBook): Promise<void>;
    init(options: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>;
    close(): void;
    goTo(target: string | number): Promise<unknown>;
    goToFraction(fraction: number): Promise<void>;
    /** A place in the book: section `index`, and a range in that section's document if given. */
    getCFI(index: number, range?: Range): string;
    goLeft(): Promise<void>;
    goRight(): Promise<void>;
    /** The next page (or screen, scrolled) in reading order. */
    next(distance?: number): Promise<void>;
  }

  export function makeBook(file: Blob | string): Promise<FoliateBook>;
}

/** The zip reader foliate-js carries (zip.js); only what reading a .docx's properties needs. */
declare module 'foliate-js/vendor/zip.js' {
  export function configure(options: { useWebWorkers: boolean }): void;
  export class BlobReader {
    constructor(blob: Blob);
  }
  export class TextWriter {}
  export interface ZipEntry {
    filename: string;
    getData?: (writer: TextWriter) => Promise<string>;
  }
  export class ZipReader {
    constructor(reader: BlobReader);
    getEntries(): Promise<ZipEntry[]>;
    close(): Promise<void>;
  }
}

declare module 'foliate-js/text-walker.js' {
  export const textWalker: unknown;
}

/**
 * Splits a section into blocks and those into sentences (or words), each named by
 * a <mark> in the SSML a block is given as; setMark(name) hands its range to `highlight`.
 */
declare module 'foliate-js/tts.js' {
  export class TTS {
    constructor(doc: Document, textWalker: unknown, highlight: (range: Range) => void, granularity?: 'word' | 'sentence');
    doc: Document;
    highlight: (range: Range) => void;
    /** The first block. */
    start(): string | undefined;
    /** The next block, or undefined after the last. */
    next(): string | undefined;
    /** The block with this place, from its sentence on. */
    from(range: Range): string | undefined;
    setMark(mark: string): void;
  }
}
