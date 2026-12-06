/**
 * foliate-js tells FB2 from other books by the file's name (.fb2, .fb2.zip, .fbz).
 * Files often come without it: Android's picker may give "1000023481" or "book.zip",
 * and FB2 books are mostly shared zipped. So the start of the file decides, and a
 * name that does not say what the file is gets the extension that does.
 */

const KNOWN = /\.(epub|fb2|fbz|fb2\.zip|mobi|azw3?|prc|cbz|txt|docx)$/i;

/** How much of the file's start is enough to recognise it. */
export const HEAD_SIZE = 4096;

/** The name of the first file inside a zip, from its first local header. */
function firstZipEntry(head: Uint8Array): string | null {
  if (head.length < 30 || head[0] !== 0x50 || head[1] !== 0x4b || head[2] !== 0x03 || head[3] !== 0x04) return null;
  const length = head[26]! | (head[27]! << 8);
  if (30 + length > head.length) return null;
  return new TextDecoder('utf-8', { fatal: false }).decode(head.subarray(30, 30 + length));
}

/**
 * Whether the start of a file is plain text: no control bytes but line breaks and
 * tabs (in UTF-16, whose every other byte is one, those are let through), and not
 * a format that itself begins with text (PDF, RTF, HTML, XML).
 */
function looksLikeText(head: Uint8Array): boolean {
  if (head.length === 0) return false;
  const start = new TextDecoder('latin1').decode(head.subarray(0, 16));
  if (/^(?:%PDF|\{\\rtf|<!DOCTYPE|<html|<\?xml)/i.test(start)) return false;
  const le = head[0] === 0xff && head[1] === 0xfe;
  const be = head[0] === 0xfe && head[1] === 0xff;
  let controls = 0;
  head.forEach((byte, index) => {
    if (byte >= 0x20 || byte === 0x09 || byte === 0x0a || byte === 0x0c || byte === 0x0d) return;
    if ((le && index % 2 === 1) || (be && index % 2 === 0)) return;
    controls++;
  });
  return controls <= head.length * 0.01;
}

/** The name the file should have for foliate to read it: the same, or with the right extension. */
export function bookName(name: string, head: Uint8Array): string {
  if (KNOWN.test(name)) return name;
  const entry = firstZipEntry(head);
  if (entry !== null) {
    if (/\.fb2$/i.test(entry)) return `${name.replace(/\.zip$/i, '')}.fb2.zip`;
    // A Word document: its list of parts comes first, and the text lives under word/.
    if (entry === '[Content_Types].xml' && new TextDecoder('latin1').decode(head).includes('word/')) return `${name}.docx`;
    return name; // EPUB and comics are told apart by what is inside, not by the name.
  }
  // FB2 is XML: its root element says so, whatever the encoding (the tag is ASCII).
  const text = new TextDecoder('latin1').decode(head);
  if (/<(?:\w+:)?FictionBook[\s>]/.test(text)) return `${name.replace(/\.xml$/i, '')}.fb2`;
  // MOBI and AZW are binary and recognised by foliate from inside; what is left and reads as text is text.
  if (looksLikeText(head)) return `${name}.txt`;
  return name;
}

/** The file itself, renamed if its name hides what it is. */
export async function recognizeBook(file: File): Promise<File> {
  if (KNOWN.test(file.name)) return file;
  const head = new Uint8Array(await file.slice(0, HEAD_SIZE).arrayBuffer());
  const name = bookName(file.name, head);
  return name === file.name ? file : new File([file], name, { type: file.type, lastModified: file.lastModified });
}
