import { makeBook, type FoliateBook } from 'foliate-js/view.js';
import { fb2, type Fb2Book } from './fb2Writer';
import { txtToBook } from './txt';

/** Files that are not books themselves but are made into one when opened. */
export const CONVERTED = /\.(?:txt|docx)$/i;

/**
 * A book from a file of any kind the app reads. Plain text and Word documents are
 * turned into FB2 each time they are opened, so the file kept (and synced) is the
 * one the reader added, and a better converter later improves books already added.
 */
export async function openBook(file: File): Promise<FoliateBook> {
  if (/\.txt$/i.test(file.name)) return fromFb2(txtToBook(new Uint8Array(await file.arrayBuffer()), file.name), file.name);
  if (/\.docx$/i.test(file.name)) {
    const { docxToBook } = await import('./docx');
    return fromFb2(await docxToBook(file), file.name);
  }
  return makeBook(file);
}

async function fromFb2(book: Fb2Book, name: string): Promise<FoliateBook> {
  const opened = await makeBook(new File([fb2(book)], `${name}.fb2`, { type: 'application/x-fictionbook+xml' }));
  // The contents list chapters only: not parts of a long text without chapters (they
  // would show by their first line), and not the notes, which follow the chapters.
  const titled = book.sections.map((section) => !!section.title);
  opened.toc = (opened.toc ?? []).filter((item) => titled[Number(item.href.split('#')[0])] === true);
  return opened;
}
