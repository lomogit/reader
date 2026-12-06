import { fb2, guessLang, splitBySize, xml, type Fb2Book, type Fb2Note, type Fb2Section } from './fb2Writer';
import { titleFromFileName } from './txt';

/**
 * A Word document (.docx) as a book: mammoth turns it into HTML, and that HTML
 * into FB2. Headings become chapters, footnotes the notes that open over the
 * text, pictures stay where they were.
 */

/** Word's "Title" and "Subtitle" styles are headings too. */
const STYLE_MAP = ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh"];

interface Open {
  level: number;
  section: Fb2Section & { sections: Fb2Section[] };
}

class Converter {
  front: string[] = [];
  top: (Fb2Section & { sections: Fb2Section[] })[] = [];
  notes: Fb2Note[] = [];
  binaries: NonNullable<Fb2Book['binaries']> = [];
  #open: Open[] = [];

  /** Where text goes now: the innermost chapter, or what comes before the first. */
  get #blocks(): string[] {
    return this.#open.at(-1)?.section.blocks ?? this.front;
  }

  body(body: Element): void {
    for (const child of Array.from(body.children)) this.#block(child, this.#blocks);
  }

  #heading(element: Element): void {
    const level = Number(element.tagName[1]);
    while ((this.#open.at(-1)?.level ?? 0) >= level) this.#open.pop();
    const { text, images } = this.#inline(element);
    const section = { title: text.replace(/\n/g, ' ').trim() || undefined, blocks: [] as string[], sections: [] as Fb2Section[] };
    if (!section.title) delete section.title;
    (this.#open.at(-1)?.section.sections ?? this.top).push(section);
    this.#open.push({ level, section });
    section.blocks.push(...images);
  }

  #block(element: Element, out: string[]): void {
    const tag = element.tagName.toLowerCase();
    if (/^h[1-6]$/.test(tag)) {
      this.#heading(element);
    } else if (tag === 'p') {
      out.push(...this.#paragraph(element));
    } else if (tag === 'ul' || tag === 'ol') {
      if (tag === 'ol' && element.querySelector(':scope > li[id^="footnote-"], :scope > li[id^="endnote-"]')) this.#notes(element);
      else this.#list(element, out, 0);
    } else if (tag === 'table') {
      out.push(this.#table(element));
    } else if (tag === 'blockquote') {
      const inner: string[] = [];
      for (const child of Array.from(element.children)) this.#block(child, inner);
      if (inner.length) out.push(`<cite>${inner.join('')}</cite>`);
    } else if (tag === 'img') {
      out.push(...this.#image(element));
    } else {
      for (const child of Array.from(element.children)) this.#block(child, this.#blocks);
    }
  }

  /** A paragraph; a line break inside it starts a new one, a picture stands on its own. */
  #paragraph(element: Element, prefix = ''): string[] {
    const { text, images } = this.#inline(element);
    const lines = text.split('\n').map((line) => line.trim());
    const paragraphs = lines.filter(Boolean).map((line, index) => `<p>${index === 0 ? prefix : ''}${line}</p>`);
    if (!paragraphs.length && !images.length) return ['<empty-line/>'];
    return [...paragraphs, ...images];
  }

  #list(list: Element, out: string[], depth: number): void {
    const ordered = list.tagName.toLowerCase() === 'ol';
    let number = 0;
    for (const item of Array.from(list.children)) {
      if (item.tagName.toLowerCase() !== 'li') continue;
      number++;
      const mark = `${'   '.repeat(depth)}${ordered ? `${number}.` : depth ? '◦' : '•'} `;
      // The item's own text, then its nested lists.
      const own = item.cloneNode(true) as Element;
      for (const nested of Array.from(own.querySelectorAll(':scope > ul, :scope > ol'))) nested.remove();
      const paragraphs = own.querySelector(':scope > p') ? Array.from(own.querySelectorAll(':scope > p')) : [own];
      paragraphs.forEach((paragraph, index) => out.push(...this.#paragraph(paragraph, index === 0 ? mark : '')));
      for (const nested of Array.from(item.querySelectorAll(':scope > ul, :scope > ol'))) this.#list(nested, out, depth + 1);
    }
  }

  #table(table: Element): string {
    const rows = Array.from(table.querySelectorAll('tr')).map((row) => {
      const cells = Array.from(row.children).map((cell) => {
        const tag = cell.tagName.toLowerCase() === 'th' ? 'th' : 'td';
        const { text } = this.#inline(cell);
        return `<${tag}>${text.replace(/\n+/g, ' ').trim()}</${tag}>`;
      });
      return `<tr>${cells.join('')}</tr>`;
    });
    return `<table>${rows.join('')}</table>`;
  }

  /** Word's footnotes and endnotes, which mammoth lists at the end. */
  #notes(list: Element): void {
    for (const item of Array.from(list.children)) {
      if (!item.id) continue;
      const own = item.cloneNode(true) as Element;
      // The arrow back to the text: the note box has its own way back.
      for (const back of Array.from(own.querySelectorAll('a[href^="#footnote-ref-"], a[href^="#endnote-ref-"]'))) back.remove();
      const blocks: string[] = [];
      for (const child of Array.from(own.children)) this.#block(child, blocks);
      const number = item.id.replace(/^\D+/, '');
      this.notes.push({ id: item.id, title: number, blocks });
    }
  }

  #image(element: Element): string[] {
    const src = element.getAttribute('src') ?? '';
    const match = /^data:([^;,]+);base64,(.*)$/s.exec(src);
    if (!match) return [];
    const id = `image${this.binaries.length + 1}`;
    this.binaries.push({ id, type: match[1]!, base64: match[2]! });
    return [`<image l:href="#${id}"/>`];
  }

  /** Text with its emphasis as FB2 inline markup; '\n' where a line breaks; pictures apart. */
  #inline(element: Element): { text: string; images: string[] } {
    const images: string[] = [];
    const walk = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) return xml(node.textContent ?? '');
      if (node.nodeType !== Node.ELEMENT_NODE) return '';
      const el = node as Element;
      const tag = el.tagName.toLowerCase();
      const inner = () => Array.from(el.childNodes).map(walk).join('');
      switch (tag) {
        case 'br':
          return '\n';
        case 'img':
          images.push(...this.#image(el));
          return '';
        case 'strong':
        case 'b':
          return wrap('strong', inner());
        case 'em':
        case 'i':
          return wrap('emphasis', inner());
        case 's':
        case 'del':
        case 'strike':
          return wrap('strikethrough', inner());
        case 'sub':
          return wrap('sub', inner());
        case 'code':
          return wrap('code', inner());
        case 'sup':
          // A note's number is a link already, raised by the reader itself.
          return el.querySelector('a[href^="#footnote-"], a[href^="#endnote-"]') ? inner() : wrap('sup', inner());
        case 'a': {
          const href = el.getAttribute('href') ?? '';
          if (/^#(?:foot|end)note-\d/.test(href)) return `<a l:href="${xml(href)}" type="note">${inner()}</a>`;
          if (/^(?:https?|mailto):/i.test(href)) return `<a l:href="${xml(href)}">${inner()}</a>`;
          return inner();
        }
        default:
          return inner();
      }
    };
    const text = Array.from(element.childNodes).map(walk).join('');
    return { text, images };
  }

  /** The chapters: what came before the first heading, then each; long ones without parts cut in size. */
  sections(): Fb2Section[] {
    const out: Fb2Section[] = [];
    if (this.front.length) out.push(...splitBySize(undefined, this.front));
    for (const section of this.top) {
      if (section.sections.length) out.push(section);
      else out.push(...splitBySize(section.title, section.blocks));
    }
    return out.length ? out : [{ blocks: [] }];
  }
}

function wrap(tag: string, inner: string): string {
  return inner.trim() ? `<${tag}>${inner}</${tag}>` : inner;
}

/** Title, author and language from the document's properties (docProps/core.xml), if set. */
async function properties(file: Blob): Promise<{ title?: string; author?: string; lang?: string }> {
  try {
    const { configure, ZipReader, BlobReader, TextWriter } = await import('foliate-js/vendor/zip.js');
    configure({ useWebWorkers: false });
    const reader = new ZipReader(new BlobReader(file));
    const entries = await reader.getEntries();
    const core = entries.find((entry) => entry.filename === 'docProps/core.xml');
    const text = core?.getData ? await core.getData(new TextWriter()) : '';
    await reader.close();
    if (!text) return {};
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const read = (name: string) => doc.getElementsByTagName(name)[0]?.textContent?.trim() || undefined;
    const title = read('dc:title');
    const author = read('dc:creator');
    const lang = read('dc:language');
    return {
      // Word fills these in by itself ("Microsoft Word - звіт.doc", "Admin"): only meaningful ones count.
      ...(title && !/^(?:microsoft word|untitled|document|документ)/i.test(title) ? { title } : {}),
      ...(author && !/^(?:admin|user|користувач|пользователь|owner)$/i.test(author) ? { author } : {}),
      ...(lang ? { lang } : {}),
    };
  } catch {
    return {};
  }
}

export async function docxToBook(file: File): Promise<Fb2Book> {
  const mammoth = await import('mammoth');
  const [{ value: html }, meta] = await Promise.all([
    mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() }, { styleMap: STYLE_MAP }),
    properties(file),
  ]);
  const doc = new DOMParser().parseFromString(`<!DOCTYPE html><html><body>${html}</body></html>`, 'text/html');
  const converter = new Converter();
  converter.body(doc.body);
  const lang = meta.lang ?? guessLang(doc.body.textContent ?? '');
  return {
    title: meta.title ?? titleFromFileName(file.name),
    ...(meta.author ? { author: meta.author } : {}),
    ...(lang ? { lang } : {}),
    sections: converter.sections(),
    notes: converter.notes,
    binaries: converter.binaries,
  };
}

export async function docxToFb2(file: File): Promise<string> {
  return fb2(await docxToBook(file));
}
