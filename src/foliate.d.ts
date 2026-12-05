// Minimal types for the parts of foliate-js this app uses; the library ships none.
declare module 'foliate-js/view.js' {
  export type LanguageMap = string | Record<string, string>;
  export type Contributor = string | { name?: LanguageMap };

  export interface TocItem {
    label: string;
    href: string;
    subitems?: TocItem[] | null;
  }

  export interface FoliateBook {
    metadata?: {
      title?: LanguageMap;
      author?: Contributor | Contributor[];
      language?: string | string[];
    };
    toc?: TocItem[] | null;
    dir?: string;
    sections: unknown[];
    getCover?: () => Promise<Blob | null> | Blob | null;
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
