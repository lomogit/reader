import type { FoliateBook, Section } from 'foliate-js/view.js';
import { describe, expect, it } from 'vitest';
import { coverOf, isImage, looksLikeCover, type Measure } from './cover';

/** Just enough of a parsed page: its text and its pictures' attributes. */
function page(text: string, images: Record<string, string>[] = []): Document {
  const elements = images.map((attributes) => ({
    getAttribute: (name: string) => attributes[name] ?? null,
    getAttributeNS: (_ns: string, name: string) => attributes[`xlink:${name}`] ?? null,
  }));
  return { body: { textContent: text }, querySelectorAll: () => elements } as unknown as Document;
}

/** A picture whose bytes are its size, "600x800", for the fake measure below. */
const picture = (size = '600x800', type = 'image/jpeg') => new Blob([size], { type });
const measure: Measure = async (image) => {
  const [width = 0, height = 0] = (await image.text()).split('x').map(Number);
  return width && height ? { width, height } : null;
};

/** An EPUB-like book whose files live in `files`, pages in the OEBPS folder. */
function epub(pages: Document[], files: Record<string, Blob>, extra: Partial<FoliateBook> = {}): FoliateBook {
  const sections: Section[] = pages.map((doc) => ({
    createDocument: () => doc,
    resolveHref: (href: string) => `OEBPS/${href.replace(/^\.\.\//, '')}`,
  }));
  return { sections, loadBlob: async (path) => files[path], ...extra };
}

describe('isImage', () => {
  it('accepts pictures and untyped data, not pages', () => {
    expect(isImage(picture())).toBe(true);
    expect(isImage(picture('1x1', 'image/svg+xml'))).toBe(true);
    expect(isImage(new Blob(['x']))).toBe(true);
    expect(isImage(new Blob(['<html/>'], { type: 'application/xhtml+xml' }))).toBe(false);
    expect(isImage(new Blob([], { type: 'image/png' }))).toBe(false);
    expect(isImage(null)).toBe(false);
  });
});

describe('looksLikeCover', () => {
  it('wants an upright or squarish picture of some size', () => {
    expect(looksLikeCover({ width: 600, height: 800 })).toBe(true);
    expect(looksLikeCover({ width: 500, height: 500 })).toBe(true);
    expect(looksLikeCover({ width: 66, height: 66 })).toBe(false);
    expect(looksLikeCover({ width: 308, height: 107 })).toBe(false);
  });
});

describe('coverOf', () => {
  it('takes the cover the metadata names', async () => {
    const cover = picture();
    expect(await coverOf({ sections: [], getCover: async () => cover }, measure)).toBe(cover);
  });

  it('takes the picture on the first page when the metadata names none', async () => {
    const book = epub([page('', [{ src: 'images/cover.jpg' }]), page('Розділ 1')], {
      'OEBPS/images/cover.jpg': new Blob(['600x900']),
    });
    const cover = await coverOf({ ...book, getCover: async () => null }, measure);
    expect(cover?.type).toBe('image/jpeg');
  });

  it('ignores a cover page handed over instead of a picture, and finds the picture on it', async () => {
    const book = epub([page('', [{ 'xlink:href': '../Images/c.png' }])], { 'OEBPS/Images/c.png': picture('600x800', 'image/png') });
    book.getCover = async () => new Blob(['<html/>'], { type: 'application/xhtml+xml' });
    expect((await coverOf(book, measure))?.type).toBe('image/png');
  });

  it('takes the cover from a first page that also carries the blurb', async () => {
    const cover = picture('600x800');
    const book = epub([page('Анотація. '.repeat(100), [{ src: 'c.jpg' }]), page('')], { 'OEBPS/c.jpg': cover });
    expect(await coverOf(book, measure)).toBe(cover);
  });

  it('skips logos and banners, and takes the largest picture on the page', async () => {
    const cover = picture('400x600');
    const book = epub([page('', [{ src: 'logo.jpg' }, { src: 'banner.jpg' }, { src: 'small.jpg' }, { src: 'big.jpg' }])], {
      'OEBPS/logo.jpg': picture('66x66'),
      'OEBPS/banner.jpg': picture('900x300'),
      'OEBPS/small.jpg': picture('200x300'),
      'OEBPS/big.jpg': cover,
    });
    expect(await coverOf(book, measure)).toBe(cover);

    const onlyLogos = epub([page('', [{ src: 'logo.jpg' }]), page('', [{ src: 'banner.jpg' }])], {
      'OEBPS/logo.jpg': picture('66x66'),
      'OEBPS/banner.jpg': picture('308x107'),
    });
    expect(await coverOf(onlyLogos, measure)).toBeNull();
  });

  it('prefers the page the book marks as its cover', async () => {
    const book = epub(
      [page('Title page'), page('Copyright'), page('Long text '.repeat(100), [{ src: 'cover.png' }])],
      { 'OEBPS/cover.png': picture('600x800', 'image/png') },
      { landmarks: [{ type: ['cover'], href: 'OEBPS/c.xhtml' }], resolveHref: () => ({ index: 2 }) },
    );
    expect((await coverOf(book, measure))?.type).toBe('image/png');
  });

  it('does not take an illustration from a later page of text', async () => {
    const book = epub([page('Передмова'), page('Довгий текст розділу. '.repeat(30), [{ src: 'fig.png' }])], {
      'OEBPS/fig.png': picture('600x800', 'image/png'),
    });
    expect(await coverOf(book, measure)).toBeNull();
  });

  it('gives null, not an error, when nothing can be read', async () => {
    const book: FoliateBook = {
      sections: [{ createDocument: () => Promise.reject(new Error('broken')) }],
      getCover: () => Promise.reject(new Error('broken')),
    };
    expect(await coverOf(book, measure)).toBeNull();
    expect(await coverOf({ sections: [{}] }, measure)).toBeNull();
    expect(await coverOf(epub([page('', [{ src: 'gone.jpg' }])], {}), measure)).toBeNull();
  });
});
