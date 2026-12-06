/**
 * Writes FictionBook 2 XML. Plain text and Word documents are turned into FB2,
 * which foliate-js already shows with chapters, contents, notes and pictures.
 *
 * The output must stay the same for the same file from version to version:
 * reading positions point into it.
 */

/** Text as XML: the five special characters escaped, characters XML forbids dropped. */
export function xml(text: string): string {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f￾￿]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export interface Fb2Section {
  /** The chapter's name as FB2 inline markup; none for a part of a long untitled text. */
  title?: string;
  /** FB2 block elements, already written: <p>…</p>, <empty-line/>, <image …/>, <table>…</table>. */
  blocks: string[];
  sections?: Fb2Section[];
}

export interface Fb2Note {
  id: string;
  /** The note's number or mark, as shown in the text. */
  title: string;
  blocks: string[];
}

export interface Fb2Book {
  title: string;
  author?: string;
  lang?: string;
  sections: Fb2Section[];
  notes?: Fb2Note[];
  /** Pictures, referred to as #id from <image l:href="#id"/>. */
  binaries?: { id: string; type: string; base64: string }[];
}

function section({ title, blocks, sections = [] }: Fb2Section): string {
  const head = title ? `<title><p>${title}</p></title>` : '';
  // FB2 wants something in every section.
  const body = blocks.length || sections.length ? blocks.join('') : '<empty-line/>';
  return `<section>${head}${body}${sections.map(section).join('')}</section>`;
}

function person(name: string): string {
  const parts = name.trim().split(/\s+/);
  const last = parts.pop() ?? '';
  return `<author>${parts.length ? `<first-name>${xml(parts.join(' '))}</first-name>` : ''}<last-name>${xml(last)}</last-name></author>`;
}

export function fb2(book: Fb2Book): string {
  const notes = book.notes?.length
    ? `<body name="notes">${book.notes
        .map((note) => `<section id="${xml(note.id)}"><title><p>${xml(note.title)}</p></title>${note.blocks.join('') || '<empty-line/>'}</section>`)
        .join('')}</body>`
    : '';
  const binaries = (book.binaries ?? [])
    .map((binary) => `<binary id="${xml(binary.id)}" content-type="${xml(binary.type)}">${binary.base64}</binary>`)
    .join('');
  return (
    '<?xml version="1.0" encoding="utf-8"?>' +
    '<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">' +
    '<description><title-info>' +
    (book.author ? person(book.author) : '') +
    `<book-title>${xml(book.title)}</book-title>` +
    (book.lang ? `<lang>${xml(book.lang)}</lang>` : '') +
    '</title-info></description>' +
    `<body>${book.sections.map(section).join('')}</body>` +
    notes +
    binaries +
    '</FictionBook>'
  );
}

/** Text is split into sections of about this many characters: a whole long book in one is slow to lay out. */
export const SECTION_SIZE = 60_000;

/** Cuts a long run of blocks into sections; the first keeps the title. */
export function splitBySize(title: string | undefined, blocks: string[], size = SECTION_SIZE): Fb2Section[] {
  const parts: Fb2Section[] = [];
  let current: string[] = [];
  let length = 0;
  for (const block of blocks) {
    if (length > 0 && length + block.length > size) {
      parts.push({ blocks: current });
      current = [];
      length = 0;
    }
    current.push(block);
    length += block.length;
  }
  if (current.length || parts.length === 0) parts.push({ blocks: current });
  if (title) parts[0]!.title = title;
  return parts;
}

/** The book's language from its letters: Ukrainian and Russian told apart by their own letters. */
export function guessLang(text: string): string | undefined {
  const sample = text.slice(0, 200_000);
  const cyrillic = sample.match(/\p{Script=Cyrillic}/gu)?.length ?? 0;
  const latin = sample.match(/\p{Script=Latin}/gu)?.length ?? 0;
  if (cyrillic > latin) {
    const ukrainian = sample.match(/[іїєґІЇЄҐ]/g)?.length ?? 0;
    const russian = sample.match(/[ыэъёЫЭЪЁ]/g)?.length ?? 0;
    const belarusian = sample.match(/[ўЎ]/g)?.length ?? 0;
    if (belarusian > ukrainian && belarusian > 0) return 'be';
    if (ukrainian >= russian && ukrainian > 0) return 'uk';
    if (russian > 0) return 'ru';
    return undefined;
  }
  return undefined;
}
