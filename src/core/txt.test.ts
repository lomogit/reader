import { describe, expect, it } from 'vitest';
import { fb2, guessLang, splitBySize, xml } from './fb2Writer';
import { decodeText, isHeading, paragraphs, titleFromFileName, txtToFb2 } from './txt';

/** Bytes of a text in a single-byte encoding, by its code table. */
function encode(text: string, table: Record<string, number>): Uint8Array {
  return Uint8Array.from([...text].map((char) => table[char] ?? char.charCodeAt(0)));
}
const cp1251: Record<string, number> = {};
const koi8u: Record<string, number> = {};
for (let byte = 0x80; byte < 0x100; byte++) {
  cp1251[new TextDecoder('windows-1251').decode(Uint8Array.of(byte))] = byte;
  koi8u[new TextDecoder('koi8-u').decode(Uint8Array.of(byte))] = byte;
}

const sample = 'Розділ перший\nСонце сідало за пагорби, і вітер ніс запах скошеної трави. Їжак ґрунтовно все обнюхав.';

describe('decodeText', () => {
  it('reads UTF-8 with and without the byte order mark', () => {
    const bytes = new TextEncoder().encode(sample);
    expect(decodeText(bytes)).toBe(sample);
    expect(decodeText(Uint8Array.of(0xef, 0xbb, 0xbf, ...bytes))).toBe(sample);
  });

  it('reads UTF-16', () => {
    const units = [...sample].flatMap((char) => [char.charCodeAt(0) & 0xff, char.charCodeAt(0) >> 8]);
    expect(decodeText(Uint8Array.of(0xff, 0xfe, ...units))).toBe(sample);
    expect(decodeText(Uint8Array.from(units))).toBe(sample);
  });

  it('tells windows-1251 from KOI8-U', () => {
    expect(decodeText(encode(sample, cp1251))).toBe(sample);
    expect(decodeText(encode(sample, koi8u))).toBe(sample);
  });

  it('reads Western text as windows-1252', () => {
    const french = 'Le cœur a ses raisons que la raison ne connaît point. À bientôt, café crème.';
    const bytes = Uint8Array.from([...french].map((char) => (char === 'œ' ? 0x9c : char.charCodeAt(0))));
    expect(decodeText(bytes)).toBe(french);
  });
});

describe('chapters and paragraphs', () => {
  it('knows a chapter’s name', () => {
    for (const heading of ['Розділ 1', 'РОЗДІЛ ПЕРШИЙ', 'Частина друга', 'Глава XII', 'Chapter 3', 'Пролог', 'XIV', '7.', 'ЧАСТИНА ПЕРША']) {
      expect(isHeading(heading), heading).toBe(true);
    }
  });

  it('does not take text for one', () => {
    for (const text of ['Книга лежала на столі.', 'Він пішов.', '— НІ!', 'США', 'Розділ, про який ніхто не знав, був довгий і нудний, як осінь.', 'Прологом до цього стала розмова.']) {
      expect(isHeading(text), text).toBe(false);
    }
  });

  it('keeps a line per paragraph', () => {
    expect(paragraphs('  Перший абзац.\n  Другий абзац.\n\n  Третій.')).toEqual(['Перший абзац.', 'Другий абзац.', 'Третій.']);
  });

  it('joins lines broken at a fixed width', () => {
    const line = 'The quick brown fox jumps over the lazy dog and keeps';
    const text = `${line}\nrunning far away.\n\n${line}\non running.\n\n${line}\nstill.`;
    expect(paragraphs(text)).toEqual([`${line} running far away.`, `${line} on running.`, `${line} still.`]);
  });
});

describe('txtToFb2', () => {
  it('makes a chapter of each chapter name, with its title joined', () => {
    const text = 'Вступні слова.\n\nРозділ 1\nПочаток\nПерший абзац.\n* * *\nДругий абзац.\nРозділ 2\nТретій абзац.';
    const out = txtToFb2(new TextEncoder().encode(text), 'Moja_knyha.txt');
    expect(out).toContain('<book-title>Moja knyha</book-title>');
    expect(out).toContain('<lang>uk</lang>');
    expect(out).toContain('<section><p>Вступні слова.</p></section>');
    expect(out).toContain('<section><title><p>Розділ 1</p></title><p>Початок</p>');
    expect(out).toContain('<subtitle>* * *</subtitle>');
    expect(out).toContain('<section><title><p>Розділ 2</p></title><p>Третій абзац.</p></section>');
  });

  it('escapes what XML would misread', () => {
    const out = txtToFb2(new TextEncoder().encode('A < B & C > D\u0001'), 'x.txt');
    expect(out).toContain('<p>A &lt; B &amp; C &gt; D</p>');
  });

  it('stays the same for the same file', () => {
    const bytes = new TextEncoder().encode(sample);
    expect(txtToFb2(bytes, 'a.txt')).toBe(txtToFb2(bytes, 'a.txt'));
  });
});

describe('fb2Writer', () => {
  it('cuts a long text into parts, the first keeping the title', () => {
    const blocks = Array.from({ length: 10 }, (_, i) => `<p>${'x'.repeat(30)}${i}</p>`);
    const parts = splitBySize('Назва', blocks, 100);
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]!.title).toBe('Назва');
    expect(parts[1]!.title).toBeUndefined();
    expect(parts.flatMap((part) => part.blocks)).toEqual(blocks);
  });

  it('writes the author, notes and pictures', () => {
    const out = fb2({
      title: 'T',
      author: 'Леся Українка',
      sections: [{ title: 'Один', blocks: ['<p>a</p>'] }],
      notes: [{ id: 'n1', title: '1', blocks: ['<p>note</p>'] }],
      binaries: [{ id: 'img1', type: 'image/png', base64: 'AAAA' }],
    });
    expect(out).toContain('<author><first-name>Леся</first-name><last-name>Українка</last-name></author>');
    expect(out).toContain('<body name="notes"><section id="n1"><title><p>1</p></title><p>note</p></section></body>');
    expect(out).toContain('<binary id="img1" content-type="image/png">AAAA</binary>');
    expect(xml('"')).toBe('&quot;');
  });

  it('guesses the language from the letters', () => {
    expect(guessLang('Їжак і ґава')).toBe('uk');
    expect(guessLang('Съешь же ещё этих мягких булок')).toBe('ru');
    expect(guessLang('Plain English')).toBeUndefined();
    expect(titleFromFileName('Lisova_pisnia.txt')).toBe('Lisova pisnia');
  });
});
