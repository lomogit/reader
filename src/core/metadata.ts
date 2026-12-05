import type { Contributor, FoliateBook, LanguageMap } from 'foliate-js/view.js';

function plain(value: LanguageMap | undefined): string {
  if (!value) return '';
  if (typeof value === 'string') return value;
  return Object.values(value)[0] ?? '';
}

function contributorName(contributor: Contributor): string {
  return typeof contributor === 'string' ? contributor : plain(contributor.name);
}

export function titleOf(book: FoliateBook, fileName: string): string {
  return plain(book.metadata?.title).trim() || fileName.replace(/\.[^.]+(\.zip)?$/i, '');
}

export function authorOf(book: FoliateBook): string {
  const author = book.metadata?.author;
  if (!author) return '';
  const list = Array.isArray(author) ? author : [author];
  return list.map(contributorName).filter(Boolean).join(', ');
}
