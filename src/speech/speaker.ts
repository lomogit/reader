import { Capacitor } from '@capacitor/core';
import { TextToSpeech } from '@capacitor-community/text-to-speech';
import { androidVoiceName, type Voice } from '../core/speech';
import { holdAwake } from '../screen';

export interface Utterance {
  text: string;
  lang?: string;
  voice?: Voice;
  rate: number;
  pitch: number;
}

/**
 * The voice the device has: the browser's speech synthesis on the website, the
 * phone's text-to-speech engine in the Android app (its WebView has none).
 */
export interface Speaker {
  isAvailable(): boolean;
  /**
   * Left without a chosen voice, the engine picks the best one itself (Android's falls back
   * from a network voice to one on the phone); otherwise the app picks for it.
   */
  readonly picksVoiceItself: boolean;
  voices(): Promise<Voice[]>;
  /** Resolves when the text has been said; it may never resolve once stop() is called. */
  speak(utterance: Utterance): Promise<void>;
  stop(): Promise<void>;
  /** Keeps the screen on while reading, or lets it sleep again. */
  keepAwake(on: boolean): Promise<void>;
  /** Opens the system's screen for installing voices, where there is one. */
  installVoices?(): Promise<void>;
}

// ---------- Website ----------

class WebSpeaker implements Speaker {
  readonly picksVoiceItself = false;
  #lock: WakeLockSentinel | null = null;
  /** Kept referenced: Chrome drops the events of an utterance it no longer sees referenced. */
  #current: SpeechSynthesisUtterance | null = null;

  isAvailable(): boolean {
    return typeof speechSynthesis !== 'undefined';
  }

  #list(): Voice[] {
    return speechSynthesis.getVoices().map((voice) => ({
      id: voice.voiceURI,
      name: voice.name,
      lang: voice.lang,
      default: voice.default,
      local: voice.localService,
    }));
  }

  /** Browsers load their voices a moment after the page; the first call may see none yet. */
  async voices(): Promise<Voice[]> {
    if (!this.isAvailable()) return [];
    const now = this.#list();
    if (now.length) return now;
    return new Promise((resolve) => {
      const done = () => {
        speechSynthesis.removeEventListener('voiceschanged', done);
        clearTimeout(timer);
        resolve(this.#list());
      };
      const timer = setTimeout(done, 2000);
      speechSynthesis.addEventListener('voiceschanged', done);
    });
  }

  speak({ text, lang, voice, rate, pitch }: Utterance): Promise<void> {
    return new Promise((resolve, reject) => {
      const utterance = new SpeechSynthesisUtterance(text);
      if (lang) utterance.lang = lang;
      const chosen = voice && speechSynthesis.getVoices().find((v) => v.voiceURI === voice.id);
      if (chosen) {
        utterance.voice = chosen;
        utterance.lang = chosen.lang;
      }
      utterance.rate = rate;
      utterance.pitch = pitch;
      utterance.onend = () => resolve();
      utterance.onerror = (event) =>
        event.error === 'interrupted' || event.error === 'canceled' ? resolve() : reject(new Error(event.error));
      this.#current = utterance;
      speechSynthesis.speak(utterance);
    });
  }

  async stop(): Promise<void> {
    this.#current = null;
    speechSynthesis.cancel();
  }

  async keepAwake(on: boolean): Promise<void> {
    try {
      if (on && !this.#lock) {
        this.#lock = (await navigator.wakeLock?.request('screen')) ?? null;
        this.#lock?.addEventListener('release', () => (this.#lock = null));
      } else if (!on && this.#lock) {
        await this.#lock.release();
        this.#lock = null;
      }
    } catch {
      // Not allowed here (a hidden tab, an old browser): the screen sleeps as usual.
    }
  }
}

// ---------- Android app ----------

class NativeSpeaker implements Speaker {
  readonly picksVoiceItself = true;
  /** The engine's voices in its own order: a voice is chosen by its place in this list. */
  #voices: Voice[] | null = null;

  isAvailable(): boolean {
    return true;
  }

  async voices(): Promise<Voice[]> {
    if (!this.#voices) {
      const { voices } = await TextToSpeech.getSupportedVoices();
      this.#voices = voices.map((voice) => ({
        id: voice.voiceURI,
        name: androidVoiceName(voice.name, voice.voiceURI, voice.localService),
        lang: voice.lang,
        default: voice.default,
        local: voice.localService,
      }));
    }
    return this.#voices;
  }

  async speak({ text, lang, voice, rate, pitch }: Utterance): Promise<void> {
    const voices = voice ? await this.voices() : [];
    const index = voice ? voices.findIndex((v) => v.id === voice.id) : -1;
    await TextToSpeech.speak({
      text,
      lang: voice?.lang ?? lang,
      rate,
      pitch,
      ...(index >= 0 ? { voice: index } : {}),
    });
  }

  async stop(): Promise<void> {
    await TextToSpeech.stop().catch(() => undefined);
  }

  async keepAwake(on: boolean): Promise<void> {
    // Shared with reading itself, which keeps the screen on for a while after each touch.
    holdAwake('speech', on);
  }

  async installVoices(): Promise<void> {
    this.#voices = null;
    await TextToSpeech.openInstall();
  }
}

let speaker: Speaker | null = null;

export function getSpeaker(): Speaker {
  speaker ??= Capacitor.isNativePlatform() ? new NativeSpeaker() : new WebSpeaker();
  return speaker;
}
