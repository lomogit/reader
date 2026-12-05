/**
 * Reading aloud, the parts that need no browser: what to say for a sentence,
 * which voice says it, and how long to wait between paragraphs.
 */

/** The name the sentence being read is highlighted under (CSS Custom Highlight API). */
export const SPEECH_HIGHLIGHT = 'reader-speech';

export type SpeechPause ='short' | 'normal' | 'long';
export const SPEECH_PAUSES: SpeechPause[] = ['short', 'normal', 'long'];

export const SPEECH_RATE_MIN = 0.5;
export const SPEECH_RATE_MAX = 2.5;
export const SPEECH_PITCH_MIN = 0.5;
export const SPEECH_PITCH_MAX = 1.5;
export const SPEECH_STEP = 0.1;

/** Silence after a paragraph and after a chapter, in milliseconds. */
const PAUSES: Record<SpeechPause, { paragraph: number; section: number }> = {
  short: { paragraph: 0, section: 400 },
  normal: { paragraph: 300, section: 1000 },
  long: { paragraph: 700, section: 1800 },
};

export function pauseAfter(pause: SpeechPause, end: 'paragraph' | 'section'): number {
  return PAUSES[pause][end];
}

/** Dialogue is said a little higher, so it stands apart from the narration. */
export const DIALOGUE_PITCH = 1.15;

/**
 * A line of dialogue: a paragraph that opens with a dash (— Ходімо!) or a
 * quotation mark («Ходімо!», “Let’s go!”).
 */
export function isDialogue(paragraph: string): boolean {
  return /^\s*(?:[—–―]|-\s|[«„“”"‘‚‹])/u.test(paragraph);
}

/** Text as a voice should get it: no soft hyphens, no line breaks, single spaces. */
export function speakableText(text: string): string {
  return text
    .replace(/­/g, '')
    .replace(/[\s ]+/g, ' ')
    .trim();
}

/** Whether the text says anything at all (not only punctuation, a dash or a star). */
export function hasWords(text: string): boolean {
  return /[\p{L}\p{N}]/u.test(text);
}

/** Whether a sentence ends here, so a break after it is a real one. */
export function endsSentence(text: string): boolean {
  return /[.!?…»"”’)\]]\s*$/u.test(text.trim());
}

/**
 * Long sentences go to the voice in parts: some browsers cut speech off after
 * about fifteen seconds. Parts end at punctuation where there is any.
 */
export function splitLong(text: string, max = 220): string[] {
  const parts: string[] = [];
  let rest = text.trim();
  while (rest.length > max) {
    const head = rest.slice(0, max);
    const atPunctuation = Math.max(
      head.lastIndexOf(', '),
      head.lastIndexOf('; '),
      head.lastIndexOf(': '),
      head.lastIndexOf(' — '),
      head.lastIndexOf(' – '),
    );
    const cut = atPunctuation > max / 3 ? atPunctuation + 1 : head.lastIndexOf(' ') > 0 ? head.lastIndexOf(' ') : max;
    parts.push(rest.slice(0, cut).trim());
    rest = rest.slice(cut).trim();
  }
  if (rest) parts.push(rest);
  return parts;
}

/** 'uk' of 'uk-UA', 'uk_UA' or 'UK'. */
export function langBase(lang: string | null | undefined): string {
  return (lang ?? '').split(/[-_]/)[0]?.toLowerCase() ?? '';
}

export interface Voice {
  /** Stable across visits: the browser's voiceURI, Android's voice name. */
  id: string;
  name: string;
  lang: string;
  default?: boolean;
  /** Works without the internet. */
  local?: boolean;
}

/** Neural voices that sound most like a person: Edge's "Natural" ones, Google's network ones. */
const NATURAL = /natural|neural|online|wavenet|enhanced|premium|network/i;

/** The voices that speak a language, the better-sounding first. */
export function voicesFor(voices: Voice[], lang: string): Voice[] {
  const base = langBase(lang);
  if (!base) return [];
  const score = (voice: Voice) => (NATURAL.test(`${voice.name} ${voice.id}`) ? 0 : 2) + (voice.default ? 0 : 1);
  return voices
    .filter((voice) => langBase(voice.lang) === base)
    .sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name));
}

/** The voice for a language: the one chosen for it if it is still there, else the best-sounding. */
export function pickVoice(voices: Voice[], lang: string, chosen: Record<string, string>): Voice | undefined {
  const matching = voicesFor(voices, lang);
  const id = chosen[langBase(lang)];
  return matching.find((voice) => voice.id === id) ?? matching[0];
}

/**
 * Android names every voice of a language alike ("Ukrainian Ukraine"); its id tells them
 * apart: uk-ua-x-hfd-local, uk-ua-x-hfd-network (better, needs the internet), uk-UA-language.
 */
export function androidVoiceName(name: string, id: string, local: boolean): string {
  const variant = /-x-([a-z0-9]+)-/i.exec(id)?.[1];
  return `${name}${variant ? ` · ${variant}` : ''}${local ? '' : ' ☁'}`;
}
