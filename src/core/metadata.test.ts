import { describe, expect, it } from 'vitest';
import { authorOf, titleOf } from './metadata';

describe('titleOf', () => {
  it('reads a plain or language-mapped title', () => {
    expect(titleOf({ sections: [], metadata: { title: 'Кобзар' } }, 'a.epub')).toBe('Кобзар');
    expect(titleOf({ sections: [], metadata: { title: { uk: 'Тіні' } } }, 'a.epub')).toBe('Тіні');
  });

  it('falls back to the file name without its extension', () => {
    expect(titleOf({ sections: [] }, 'Lisova pisnia.fb2.zip')).toBe('Lisova pisnia');
    expect(titleOf({ sections: [], metadata: { title: '  ' } }, 'book.epub')).toBe('book');
  });
});

describe('authorOf', () => {
  it('joins several contributors of either shape', () => {
    const book = { sections: [], metadata: { author: ['Леся Українка', { name: { uk: 'Іван Франко' } }] } };
    expect(authorOf(book)).toBe('Леся Українка, Іван Франко');
  });

  it('is empty when there is none', () => {
    expect(authorOf({ sections: [] })).toBe('');
  });
});
