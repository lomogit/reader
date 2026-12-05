import { TTS } from 'foliate-js/tts.js';
import { textWalker } from 'foliate-js/text-walker.js';
import type { View } from 'foliate-js/view.js';
import { JOIN_ATTRIBUTE } from '../core/brokenParagraphs';
import { looksLikeNoteReference } from '../core/links';
import {
  DIALOGUE_PITCH,
  SPEECH_HIGHLIGHT,
  endsSentence,
  hasWords,
  isDialogue,
  langBase,
  pauseAfter,
  pickVoice,
  speakableText,
  splitLong,
  type Voice,
} from '../core/speech';
import type { ReaderSettings } from '../core/types';
import { getSpeaker, type Speaker } from './speaker';

export type ReadAloudState = 'stopped' | 'playing' | 'paused';

/** Something the reader should be told: no voice for the book's language, or the voice failed. */
export type ReadAloudProblem = { kind: 'no-voice'; lang: string } | { kind: 'failed'; detail: string };

/** One sentence: what to say and where it is in the text. */
interface Sentence {
  /** More than one when a paragraph broken in a PDF goes on in the next one. */
  ranges: Range[];
  text: string;
  lang: string;
  dialogue: boolean;
  /** A pause follows: the paragraph ends here. */
  endsParagraph: boolean;
}

const XML_NS = 'http://www.w3.org/XML/1998/namespace';

/** Notes' numbers and ruby annotations are on the page, not in the sentence. */
function isUnspoken(node: Node): boolean {
  const element = node.parentElement;
  if (!element) return false;
  if (element.closest('rt, rp')) return true;
  const link = element.closest('a');
  return !!link && looksLikeNoteReference(link);
}

/** What a range says, without what is not to be said. */
function textOf(range: Range): string {
  const root = range.commonAncestorContainer;
  if (root.nodeType === Node.TEXT_NODE) {
    return isUnspoken(root) ? '' : (root.textContent ?? '').slice(range.startOffset, range.endOffset);
  }
  const doc = root.ownerDocument ?? (root as Document);
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let text = '';
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!range.intersectsNode(node) || isUnspoken(node)) continue;
    const value = node.textContent ?? '';
    const start = node === range.startContainer ? range.startOffset : 0;
    const end = node === range.endContainer ? range.endOffset : value.length;
    text += value.slice(start, end);
  }
  return text;
}

function langOf(node: Node, fallback: string): string {
  const first = node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
  for (let element: Element | null = first; element; element = element.parentElement) {
    const lang = element.getAttribute?.('lang') || element.getAttributeNS?.(XML_NS, 'lang');
    if (lang) return lang;
  }
  return fallback;
}

/** -1 if the place is before the range, 0 inside it, 1 after it. */
function where(visible: Range | undefined, node: Node, offset: number): number {
  try {
    return visible ? visible.comparePoint(node, offset) : -1;
  } catch {
    return -1; // Another document: not on screen.
  }
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Reads the open book aloud from the place on screen, sentence by sentence,
 * highlighting each and turning pages and chapters as it goes.
 */
export class ReadAloud {
  #speaker: Speaker = getSpeaker();
  #state: ReadAloudState = 'stopped';
  /** Bumped whenever what is being said is cut short; a reading loop of an older one stops. */
  #run = 0;
  #voices: Voice[] = [];

  #tts: TTS | null = null;
  #captured: Range | null = null;
  /** The section's sentences read so far and the next ones. */
  #sentences: Sentence[] = [];
  #index = 0;
  /** The first block, taken from where reading starts; then the section's next blocks. */
  #firstBlock: string | undefined;
  #sectionDone = false;

  constructor(
    private readonly view: View,
    private readonly settings: () => ReaderSettings,
    private readonly onState: (state: ReadAloudState) => void,
    private readonly onProblem: (problem: ReadAloudProblem) => void,
  ) {}

  get state(): ReadAloudState {
    return this.#state;
  }

  isAvailable(): boolean {
    return this.#speaker.isAvailable();
  }

  #setState(state: ReadAloudState): void {
    if (this.#state === state) return;
    this.#state = state;
    void this.#speaker.keepAwake(state === 'playing');
    this.onState(state);
  }

  /** Starts reading from the top of the page on screen. Call it from a click: browsers want one. */
  async start(): Promise<void> {
    if (!this.isAvailable()) {
      this.onProblem({ kind: 'failed', detail: 'speech synthesis is not available' });
      return;
    }
    this.#attachHere();
    this.#setState('playing');
    const run = ++this.#run;
    this.#voices = await this.#speaker.voices().catch(() => []);
    if (run === this.#run) void this.#read(run);
  }

  pause(): void {
    if (this.#state !== 'playing') return;
    this.#run++;
    void this.#speaker.stop();
    this.#setState('paused');
  }

  resume(): void {
    if (this.#state !== 'paused') return;
    this.#setState('playing');
    void this.#read(++this.#run);
  }

  stop(): void {
    this.#run++;
    void this.#speaker.stop();
    this.#clearHighlight();
    this.#tts = null;
    this.#sentences = [];
    this.#setState('stopped');
  }

  /** The next or the previous sentence; while paused it is only shown. */
  skip(by: 1 | -1): void {
    if (this.#state === 'stopped') return;
    this.#run++;
    void this.#speaker.stop();
    this.#index = Math.max(0, this.#index + by);
    if (this.#state === 'playing') {
      void this.#read(this.#run);
    } else {
      this.#fill();
      const sentence = this.#sentences[this.#index];
      if (sentence) void this.#show(sentence);
    }
  }

  /** The reader went somewhere else in the book: reading goes on from there. */
  followView(): void {
    if (this.#state === 'stopped') return;
    this.#run++;
    void this.#speaker.stop();
    this.#attachHere();
    if (this.#state === 'playing') void this.#read(this.#run);
  }

  // ---------- Where the sentences come from ----------

  #doc(): Document | undefined {
    return this.view.renderer.getContents()[0]?.doc;
  }

  #attach(doc: Document): TTS {
    this.#clearHighlight();
    this.#tts = new TTS(doc, textWalker, (range) => (this.#captured = range), 'sentence');
    this.#sentences = [];
    this.#index = 0;
    this.#sectionDone = false;
    this.#firstBlock = undefined;
    return this.#tts;
  }

  /** Reading starts at the first sentence on screen. */
  #attachHere(): void {
    const doc = this.#doc();
    if (!doc) return;
    const tts = this.#attach(doc);
    const visible = this.view.lastLocation?.range;
    try {
      this.#firstBlock = visible && visible.startContainer.ownerDocument === doc ? tts.from(visible) : tts.start();
    } catch {
      this.#firstBlock = tts.start();
    }
  }

  /** The sentences of one block of text (a paragraph, a heading). */
  #block(ssml: string): Sentence[] {
    const tts = this.#tts!;
    const doc = tts.doc;
    const fallbackLang = doc.documentElement.lang || '';
    const names = [...ssml.matchAll(/<mark\b[^>]*\bname="([^"]*)"/g)].map((match) => match[1]!);
    const said = new DOMParser().parseFromString(ssml, 'application/xml').documentElement.textContent ?? '';
    const dialogue = isDialogue(said);
    const sentences: Sentence[] = [];
    for (const name of names) {
      this.#captured = null;
      tts.setMark(name);
      const range = this.#captured as Range | null;
      if (!range) continue;
      const text = speakableText(textOf(range));
      if (!hasWords(text)) continue;
      sentences.push({ ranges: [range], text, lang: langOf(range.startContainer, fallbackLang), dialogue, endsParagraph: false });
    }
    const last = sentences.at(-1);
    if (last) last.endsParagraph = true;
    return sentences;
  }

  /** Reads ahead one block, so the sentence about to be said knows whether its paragraph goes on. */
  #fill(): void {
    while (!this.#sectionDone && this.#index >= this.#sentences.length - 1) {
      const ssml = this.#firstBlock ?? this.#tts?.next();
      this.#firstBlock = undefined;
      if (!ssml) {
        this.#sectionDone = true;
        break;
      }
      const block = this.#block(ssml);
      const previous = this.#sentences.at(-1);
      const first = block[0];
      // A paragraph that a PDF broke in two (see brokenParagraphs) is one paragraph to the ear.
      const joined = first?.ranges[0]?.startContainer.parentElement?.closest(`[${JOIN_ATTRIBUTE}="next"]`);
      if (previous && first && joined) {
        previous.endsParagraph = false;
        if (!endsSentence(previous.text)) {
          previous.text = `${previous.text} ${first.text}`;
          previous.ranges.push(...first.ranges);
          previous.endsParagraph = block.length === 1;
          block.shift();
        }
      }
      this.#sentences.push(...block);
    }
  }

  async #nextSection(): Promise<boolean> {
    const before = this.view.renderer.getContents()[0]?.index;
    await this.view.renderer.nextSection();
    const contents = this.view.renderer.getContents()[0];
    if (!contents || contents.index === before) return false;
    this.#attach(contents.doc);
    return true;
  }

  // ---------- Saying them ----------

  async #read(run: number): Promise<void> {
    while (run === this.#run) {
      // The reader opened another chapter meanwhile (the contents, a link).
      if (this.#tts && this.#doc() !== this.#tts.doc) this.#attachHere();
      if (!this.#tts) this.#attachHere();
      if (!this.#tts) return this.stop();
      this.#fill();
      const sentence = this.#sentences[this.#index];
      if (!sentence) {
        await sleep(pauseAfter(this.settings().speechPause, 'section'));
        if (run !== this.#run) return;
        if (!(await this.#nextSection())) return this.stop(); // The end of the book.
        continue;
      }
      void this.#show(sentence);
      const settings = this.settings();
      const voice = pickVoice(this.#voices, sentence.lang, settings.speechVoices);
      const chosen = settings.speechVoices[langBase(sentence.lang)] === voice?.id;
      // Without a voice for the language a browser says nothing and ends at once: the book
      // would race by in silence. (An empty list says nothing about it: some engines list none.)
      if (!voice && this.#voices.length > 0 && langBase(sentence.lang)) {
        this.onProblem({ kind: 'no-voice', lang: sentence.lang });
        this.pause();
        return;
      }
      const pitch = Math.min(2, settings.speechPitch * (settings.speechDialogue && sentence.dialogue ? DIALOGUE_PITCH : 1));
      try {
        for (const part of splitLong(sentence.text)) {
          await this.#speaker.speak({
            text: part,
            lang: sentence.lang,
            voice: chosen || !this.#speaker.picksVoiceItself ? voice : undefined,
            rate: settings.speechRate,
            pitch,
          });
          if (run !== this.#run) return;
        }
      } catch (error) {
        if (run !== this.#run) return;
        console.error(error);
        this.onProblem({ kind: 'failed', detail: error instanceof Error ? error.message : String(error) });
        this.pause();
        return;
      }
      if (sentence.endsParagraph) {
        const pause = pauseAfter(settings.speechPause, 'paragraph');
        if (pause) await sleep(pause);
      }
      if (run !== this.#run) return;
      this.#index++;
    }
  }

  // ---------- Showing them ----------

  /** Highlights the sentence and turns to its page if it is not on screen. */
  async #show(sentence: Sentence): Promise<void> {
    const start = sentence.ranges[0]!;
    const win = start.startContainer.ownerDocument?.defaultView as (Window & typeof globalThis) | null;
    if (win?.CSS?.highlights && win.Highlight) {
      win.CSS.highlights.set(SPEECH_HIGHLIGHT, new win.Highlight(...sentence.ranges));
    }
    const at = () => where(this.view.lastLocation?.range, start.startContainer, start.startOffset);
    let place = at();
    // Just past the page: turn it as a reader would, with the usual slide.
    if (place > 0) {
      await this.view.next();
      place = at();
    }
    if (place !== 0) await this.view.renderer.scrollToAnchor(start);
  }

  #clearHighlight(): void {
    const win = this.#tts?.doc.defaultView as (Window & typeof globalThis) | null | undefined;
    win?.CSS?.highlights?.delete(SPEECH_HIGHLIGHT);
  }
}
