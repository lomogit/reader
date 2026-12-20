import { useSyncExternalStore } from 'react';
import { en, type Messages } from './en';

export type { Messages };

/**
 * The languages offered, each named in itself. English is built in; every other
 * one is its own file here (src/i18n/<code>.ts exporting `<code>`), loaded when chosen.
 * Adding a language is that file and a line in this list. Russian is not offered.
 */
export const LANGUAGES = [
  { code: 'en', name: 'English' },
  { code: 'uk', name: 'Українська' },
  { code: 'be', name: 'Беларуская' },
  { code: 'bg', name: 'Български' },
  { code: 'cs', name: 'Čeština' },
  { code: 'da', name: 'Dansk' },
  { code: 'de', name: 'Deutsch' },
  { code: 'el', name: 'Ελληνικά' },
  { code: 'es', name: 'Español' },
  { code: 'et', name: 'Eesti' },
  { code: 'fi', name: 'Suomi' },
  { code: 'fr', name: 'Français' },
  { code: 'hr', name: 'Hrvatski' },
  { code: 'hu', name: 'Magyar' },
  { code: 'it', name: 'Italiano' },
  { code: 'lt', name: 'Lietuvių' },
  { code: 'lv', name: 'Latviešu' },
  { code: 'nb', name: 'Norsk bokmål' },
  { code: 'nl', name: 'Nederlands' },
  { code: 'pl', name: 'Polski' },
  { code: 'pt', name: 'Português' },
  { code: 'ro', name: 'Română' },
  { code: 'sk', name: 'Slovenčina' },
  { code: 'sl', name: 'Slovenščina' },
  { code: 'sv', name: 'Svenska' },
] as const;

export type Language = (typeof LANGUAGES)[number]['code'];

const DEFAULT: Language = 'en';
const KEY = 'reader.language';
/**
 * Browser language tags that mean one of ours under another code. Russian is not
 * offered; a Russian browser gets Ukrainian.
 */
const ALIASES: Record<string, Language> = { no: 'nb', nn: 'nb', ru: 'uk' };

const loaders = import.meta.glob<Record<string, Messages>>(['./*.ts', '!./index.ts', '!./en.ts', '!./*.test.ts']);

async function load(code: Language): Promise<Messages> {
  if (code === 'en') return en;
  const loader = loaders[`./${code}.ts`];
  const module = loader ? await loader() : undefined;
  const messages = module?.[code];
  if (!messages) throw new Error(`No dictionary for ${code}`);
  return messages;
}

function isLanguage(code: string | null | undefined): code is Language {
  return LANGUAGES.some((language) => language.code === code);
}

/** The first of the browser's preferred languages that the app has, else English. */
export function pickLanguage(preferred: readonly string[]): Language {
  for (const tag of preferred) {
    const base = tag.toLowerCase().split('-')[0] ?? '';
    const code = ALIASES[base] ?? base;
    if (isLanguage(code)) return code;
  }
  return DEFAULT;
}

function initial(): Language {
  try {
    const stored = localStorage.getItem(KEY);
    if (isLanguage(stored)) return stored;
  } catch {
    // Storage unavailable: fall through to the browser's preference.
  }
  return pickLanguage(typeof navigator === 'undefined' ? [] : (navigator.languages ?? [navigator.language]));
}

interface State {
  language: Language;
  messages: Messages;
}

let state: State = { language: DEFAULT, messages: en };
const listeners = new Set<() => void>();

function show(next: State): void {
  state = next;
  if (typeof document !== 'undefined') {
    document.documentElement.lang = next.language;
    document.title = next.messages.appName;
  }
  for (const listener of listeners) listener();
}

/** Loads the language to start in; the app renders once this settles. */
export async function initI18n(): Promise<void> {
  const language = initial();
  try {
    show({ language, messages: await load(language) });
  } catch (error) {
    console.warn('Dictionary not loaded, using English', error);
    show({ language: DEFAULT, messages: en });
  }
}

export async function setLanguage(next: Language): Promise<void> {
  if (next === state.language) return;
  const messages = await load(next);
  try {
    localStorage.setItem(KEY, next);
  } catch {
    // Not remembered, but still switched for this visit.
  }
  show({ language: next, messages });
}

export function getLanguage(): Language {
  return state.language;
}

/** The current dictionary, for code outside React components. */
export function t(): Messages {
  return state.messages;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function useState(): State {
  return useSyncExternalStore(subscribe, () => state);
}

/** The current dictionary; the component re-renders when the language changes. */
export function useI18n(): Messages {
  return useState().messages;
}

export function useLanguage(): Language {
  return useState().language;
}

/** "today at 14:16" or "5 December, 14:16" in the current language. */
export function formatTime(at: number): string {
  const messages = t();
  const date = new Date(at);
  if (new Date().toDateString() === date.toDateString()) {
    return messages.sync.today(date.toLocaleTimeString(messages.locale, { hour: '2-digit', minute: '2-digit' }));
  }
  return date.toLocaleString(messages.locale, { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}

/** Splits a message around one {placeholder}, so the part in between can be styled. */
export function splitAt(message: string, placeholder: string): [string, string] {
  const [before = '', after = ''] = message.split(`{${placeholder}}`);
  return [before, after];
}
