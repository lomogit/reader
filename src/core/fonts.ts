import { createStore, del, get, set, values } from 'idb-keyval';

/** A font file the reader added; it stays on this device only. */
export interface UserFont {
  id: string;
  /** From the file's name, for the list. */
  name: string;
  addedAt: number;
  file: Blob;
}

const fonts = createStore('reader-fonts', 'fonts');

/** What the file picker offers. */
export const FONT_FILE_TYPES = '.ttf,.otf,.woff,.woff2,font/ttf,font/otf,font/woff,font/woff2';

export async function listFonts(): Promise<UserFont[]> {
  const all = await values<UserFont>(fonts);
  return all.sort((a, b) => a.addedAt - b.addedAt);
}

export function getFont(id: string): Promise<UserFont | undefined> {
  return get<UserFont>(id, fonts);
}

/** "Literata-Regular.ttf" → "Literata Regular". */
export function fontName(fileName: string): string {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
  return base || fileName;
}

/** Throws if the browser can't read the file as a font. */
export async function addFont(file: File): Promise<UserFont> {
  const data = await file.arrayBuffer();
  await new FontFace('Reader font check', data).load();
  const font: UserFont = {
    id: crypto.randomUUID(),
    name: fontName(file.name),
    addedAt: Date.now(),
    file: new Blob([data], { type: file.type || 'font/ttf' }),
  };
  await set(font.id, font, fonts);
  return font;
}

export function removeFont(id: string): Promise<void> {
  return del(id, fonts);
}
