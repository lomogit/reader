import { describe, expect, it } from 'vitest';
import { bookName } from './bookFormat';

const ascii = (text: string) => new TextEncoder().encode(text);

/** The start of a zip whose first file is `entry`. */
function zipStart(entry: string): Uint8Array {
  const name = ascii(entry);
  const head = new Uint8Array(30 + name.length);
  head.set([0x50, 0x4b, 0x03, 0x04]);
  head[26] = name.length;
  head.set(name, 30);
  return head;
}

describe('bookName', () => {
  it('keeps a name that already says what the file is', () => {
    expect(bookName('Kniga.fb2', ascii('anything'))).toBe('Kniga.fb2');
    expect(bookName('Kniga.EPUB', zipStart('mimetype'))).toBe('Kniga.EPUB');
  });

  it('recognises FB2 without its extension, in any encoding', () => {
    const fb2 = '<?xml version="1.0" encoding="windows-1251"?>\n<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0">';
    expect(bookName('1000023481', ascii(fb2))).toBe('1000023481.fb2');
    expect(bookName('Kniga.xml', ascii(fb2))).toBe('Kniga.fb2');
  });

  it('recognises FB2 packed in a zip', () => {
    expect(bookName('Kniga.zip', zipStart('Kniga.fb2'))).toBe('Kniga.fb2.zip');
    expect(bookName('1000023481', zipStart('kniga.FB2'))).toBe('1000023481.fb2.zip');
  });

  it('leaves other zips and files to foliate', () => {
    expect(bookName('Kniga.zip', zipStart('mimetype'))).toBe('Kniga.zip');
    expect(bookName('notes.txt', ascii('Just text'))).toBe('notes.txt');
  });
});

describe('bookName for documents', () => {
  it('recognises a Word document and plain text without their extensions', () => {
    const docx = new Uint8Array(200);
    docx.set(zipStart('[Content_Types].xml'));
    docx.set(ascii('PK..word/document.xml'), 100);
    expect(bookName('1000023482', docx)).toBe('1000023482.docx');
    expect(bookName('1000023483', ascii('Розділ 1\nСонце сідало.\n'))).toBe('1000023483.txt');
  });

  it('does not take a binary or another text-based format for text', () => {
    const mobi = new Uint8Array(100);
    mobi.set(ascii('My_Book'));
    mobi.set(ascii('BOOKMOBI'), 60);
    expect(bookName('book', mobi)).toBe('book');
    expect(bookName('scan', ascii('%PDF-1.7\nstuff'))).toBe('scan');
  });
});
