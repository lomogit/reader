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
    /** The section a link points to. */
    resolveHref?: (href: string) => { index: number } | null;
    /** EPUB: a file inside the book, by its path. */
    loadBlob?: (path: string) => Promise<Blob | null | undefined>;
    resources?: { getItemByHref?: (href: string) => { mediaType?: string } | undefined };
  }

  export interface RelocateDetail {
    /** Progress through the whole book, 0..1. */
    fraction?: number;
    cfi: string;
    tocItem?: TocItem | null;
  }

  export interface Renderer extends HTMLElement {
    setStyles?: (css: string) => void;
  }

  export class View extends HTMLElement {
    book: FoliateBook;
    renderer: Renderer;
    open(file: Blob | string): Promise<void>;
    init(options: { lastLocation?: string | null; showTextStart?: boolean }): Promise<void>;
    close(): void;
    goTo(target: string | number): Promise<unknown>;
    goToFraction(fraction: number): Promise<void>;
    goLeft(): Promise<void>;
    goRight(): Promise<void>;
  }

  export function makeBook(file: Blob | string): Promise<FoliateBook>;
}
