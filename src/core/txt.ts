import { fb2, guessLang, splitBySize, xml, type Fb2Book, type Fb2Section } from './fb2Writer';

/**
 * Plain text as a book. A .txt file says nothing about its encoding, its
 * paragraphs or its chapters, so all three are worked out from the text.
 */

/**
 * The text of a file in whatever encoding it came: UTF-8 or UTF-16 (with or
 * without a byte order mark), or one of the old single-byte encodings —
 * windows-1251 and KOI8-U for Cyrillic, windows-1252 for Western text.
 */
export function decodeText(bytes: Uint8Array): string {
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  // UTF-16 without a mark: the high byte of every character is a control byte
  // (0x00 for Latin, 0x04 for Cyrillic), which real text never has.
  const sample = bytes.subarray(0, 4000);
  let oddControls = 0;
  let evenControls = 0;
  sample.forEach((byte, index) => {
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d) {
      if (index % 2) oddControls++;
      else evenControls++;
    }
  });
  if (oddControls > sample.length / 4) return new TextDecoder('utf-16le').decode(bytes);
  if (evenControls > sample.length / 4) return new TextDecoder('utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    // Not UTF-8: one of the single-byte encodings.
  }
  const cp1251 = new TextDecoder('windows-1251').decode(bytes);
  const cyrillic = cp1251.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  const latin = cp1251.match(/[A-Za-z]/g)?.length ?? 0;
  // A few accented letters among Latin ones: Western text.
  if (cyrillic < (cyrillic + latin) * 0.2) return new TextDecoder('windows-1252').decode(bytes);
  // windows-1251 and KOI8 put small and capital letters in each other's places:
  // the right one gives mostly small letters, as any text has.
  const koi8 = new TextDecoder('koi8-u').decode(bytes);
  const small = (text: string) => text.match(/[а-яіїєґё]/g)?.length ?? 0;
  return small(koi8) > small(cp1251) ? koi8 : cp1251;
}

/** Words that open a chapter's name with its number: "Розділ 3", "Частина друга", "Chapter XII". */
const NUMBERED =
  'розділ|глава|частина|книга|том|раздел|часть|chapter|part|book|' +
  'rozdział|część|kapitola|kapitel|teil|chapitre|partie|capitolo|capítulo|parte';
/** Chapters that need no number. */
const NAMED =
  'пролог|епілог|передмова|післямова|вступ|эпилог|предисловие|послесловие|введение|' +
  'prologue|epilogue|preface|introduction|afterword|foreword';
const CHAPTER = new RegExp(String.raw`^(?:(?:${NUMBERED})\s+(?:\d+|[IVXLC]+\b|\p{L}+)|(?:${NAMED})(?!\p{L}))`, 'iu');
/** "I", "XII.", "7", "7." alone on the line. */
const NUMBER_ONLY = /^(?:[IVXLC]{1,7}|\d{1,3})\.?$/;
const SCENE_BREAK = /^[*\s]{3,}$|^[-–—=~#]{3,}$/;

/** Whether a paragraph is a chapter's name rather than text. */
export function isHeading(paragraph: string): boolean {
  const text = paragraph.trim();
  if (!text || text.length > 80) return false;
  if (NUMBER_ONLY.test(text)) return true;
  const words = text.split(/\s+/).length;
  // A chapter's name starts with a capital and is not a sentence: "Книга лежала на столі." is text.
  if (CHAPTER.test(text) && /^\p{Lu}/u.test(text) && words <= 8 && !/[,;!?…]$|[^\dIVXLC]\.$/u.test(text)) return true;
  // A short line all in capitals: "ЧАСТИНА ПЕРША"; not a shout in dialogue ("— НІ!").
  const letters = text.match(/\p{L}/gu) ?? [];
  return (
    letters.length >= 4 &&
    letters.length <= 60 &&
    !/\p{Ll}/u.test(text) &&
    !/^[—–\-«"„“']/.test(text) &&
    !/[,;!?…]$/.test(text)
  );
}

/**
 * The paragraphs of a text. Two habits: a line per paragraph (what most books in
 * .txt do), or lines broken at a fixed width with an empty line between
 * paragraphs (Project Gutenberg and the like), which are joined back.
 */
export function paragraphs(text: string): string[] {
  const lines = text.replace(/\t/g, '    ').split(/\r\n|\r|\n|\u2028|\u2029/).map((line) => line.trimEnd());
  const blocks: string[][] = [[]];
  for (const line of lines) {
    if (line.trim()) blocks.at(-1)!.push(line);
    else if (blocks.at(-1)!.length) blocks.push([]);
  }
  const filled = blocks.filter((block) => block.length);
  const multi = filled.filter((block) => block.length > 1);
  const widths = multi.flatMap((block) => block.slice(0, -1).map((line) => line.trim().length)).sort((a, b) => a - b);
  const median = widths[Math.floor(widths.length / 2)] ?? 0;
  const wrapped = filled.length >= 3 && multi.length >= filled.length / 2 && median >= 40 && median <= 100;
  if (!wrapped) return lines.map((line) => line.trim()).filter(Boolean);
  return filled.flatMap((block) => {
    // Inside a block, an indented line still starts a paragraph of its own.
    const out: string[] = [];
    for (const line of block) {
      if (out.length && !/^\s{2,}/.test(line) && !isHeading(line)) out[out.length - 1] += ` ${line.trim()}`;
      else out.push(line.trim());
    }
    return out;
  });
}

/** A file name as a title: no extension, no underscores. */
export function titleFromFileName(name: string): string {
  return name
    .replace(/\.[^.]+$/, '')
    .replace(/[_]+/g, ' ')
    .trim();
}

/** FB2 for a plain text file: chapters where the text has chapter names, else parts of even size. */
export function txtToFb2(bytes: Uint8Array, fileName: string): string {
  return fb2(txtToBook(bytes, fileName));
}

export function txtToBook(bytes: Uint8Array, fileName: string): Fb2Book {
  const text = decodeText(bytes);
  const sections: Fb2Section[] = [];
  let title: string | undefined;
  let blocks: string[] = [];
  const close = () => {
    if (title || blocks.length) sections.push(...splitBySize(title, blocks));
    title = undefined;
    blocks = [];
  };
  for (const paragraph of paragraphs(text)) {
    if (SCENE_BREAK.test(paragraph)) {
      blocks.push(`<subtitle>${xml(paragraph.replace(/\s+/g, ' '))}</subtitle>`);
    } else if (isHeading(paragraph)) {
      // "Розділ 1" followed by its name on the next line: one title.
      if (title && blocks.length === 0) {
        title += `. ${xml(paragraph)}`;
        continue;
      }
      close();
      title = xml(paragraph);
    } else {
      blocks.push(`<p>${xml(paragraph)}</p>`);
    }
  }
  close();
  const lang = guessLang(text);
  return { title: titleFromFileName(fileName), ...(lang ? { lang } : {}), sections };
}
