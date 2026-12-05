import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS, bookCss, normalizeSettings } from './settings';
import { androidVoiceName, endsSentence, hasWords, isDialogue, langBase, pickVoice, speakableText, splitLong, voicesFor, type Voice } from './speech';

describe('what is said', () => {
  it('drops soft hyphens and line breaks', () => {
    expect(speakableText('  нейтрин­ного\n  спалаху ')).toBe('нейтринного спалаху');
  });

  it('skips what has no words', () => {
    expect(hasWords('* * *')).toBe(false);
    expect(hasWords('— ')).toBe(false);
    expect(hasWords('1')).toBe(true);
  });

  it('knows where a sentence ends', () => {
    expect(endsSentence('Він пішов.')).toBe(true);
    expect(endsSentence('«Куди?»')).toBe(true);
    expect(endsSentence('після нейтринного')).toBe(false);
  });

  it('tells dialogue from narration', () => {
    expect(isDialogue('— Ходімо, — сказав він.')).toBe(true);
    expect(isDialogue('«Куди?» — спитала вона.')).toBe(true);
    expect(isDialogue('“Let’s go,” he said.')).toBe(true);
    expect(isDialogue('Він довго мовчав.')).toBe(false);
    expect(isDialogue('-20 градусів')).toBe(false);
  });

  it('splits a long sentence at its commas', () => {
    const sentence = `${'слово '.repeat(30).trim()}, ${'інше '.repeat(30).trim()}.`;
    const parts = splitLong(sentence, 220);
    expect(parts.length).toBe(2);
    expect(parts[0]!.endsWith(',')).toBe(true);
    expect(parts.join(' ')).toBe(sentence);
    expect(splitLong('Коротке речення.')).toEqual(['Коротке речення.']);
  });
});

describe('voices', () => {
  const voices: Voice[] = [
    { id: 'en', name: 'Microsoft David', lang: 'en-US' },
    { id: 'uk-1', name: 'Microsoft Ostap', lang: 'uk-UA' },
    { id: 'uk-2', name: 'Microsoft Polina Online (Natural) - Ukrainian (Ukraine)', lang: 'uk-UA' },
    { id: 'uk-3', name: 'uk-ua-x-hfd-local', lang: 'uk_UA', default: true },
  ];

  it('reads the base of a language code', () => {
    expect(langBase('uk-UA')).toBe('uk');
    expect(langBase('UK_ua')).toBe('uk');
    expect(langBase(undefined)).toBe('');
  });

  it('offers the voices of the language, natural ones first', () => {
    expect(voicesFor(voices, 'uk').map((voice) => voice.id)).toEqual(['uk-2', 'uk-3', 'uk-1']);
    expect(voicesFor(voices, 'de')).toEqual([]);
  });

  it('tells Android’s voices of one language apart', () => {
    expect(androidVoiceName('Ukrainian Ukraine', 'uk-ua-x-hfd-network', false)).toBe('Ukrainian Ukraine · hfd ☁');
    expect(androidVoiceName('Ukrainian Ukraine', 'uk-ua-x-hfd-local', true)).toBe('Ukrainian Ukraine · hfd');
    expect(androidVoiceName('Ukrainian Ukraine', 'uk-UA-language', true)).toBe('Ukrainian Ukraine');
  });

  it('keeps the chosen voice while it is there', () => {
    expect(pickVoice(voices, 'uk-UA', { uk: 'uk-1' })?.id).toBe('uk-1');
    expect(pickVoice(voices, 'uk-UA', { uk: 'gone' })?.id).toBe('uk-2');
    expect(pickVoice(voices, 'de', {})).toBeUndefined();
  });
});

describe('read-aloud settings', () => {
  it('are filled in and kept in range', () => {
    expect(normalizeSettings({}).speechRate).toBe(1);
    const settings = normalizeSettings({
      speechRate: 9,
      speechPitch: 1.23,
      speechPause: 'endless',
      speechVoices: { uk: 'uk-2', 'not a language': 'x', en: 5 },
    });
    expect(settings.speechRate).toBe(2.5);
    expect(settings.speechPitch).toBe(1.2);
    expect(settings.speechPause).toBe('normal');
    expect(settings.speechVoices).toEqual({ uk: 'uk-2' });
  });

  it('highlight the sentence being read', () => {
    expect(bookCss(DEFAULT_SETTINGS)).toContain('::highlight(reader-speech)');
  });
});
