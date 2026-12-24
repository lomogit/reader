import { useEffect, useRef, useState } from 'react';
import type { LinkDetail, RelocateDetail, TocItem, View } from 'foliate-js/view.js';
import { openBook } from '../core/openBook';
import { useBackButton } from '../backButton';
import { deviceId, getBookFile, getPosition, listBooks, savePosition } from '../core/library';
import { findLinkTarget, findNoteByNumber, looksLikeNoteReference, markerOfLink, noteText } from '../core/links';
import { markBrokenParagraphs } from '../core/brokenParagraphs';
import { bookPage, loadPageCounts, savePageCounts, type BookPage, type PageCounts } from '../core/pages';
import { shouldOfferRemote } from '../core/position';
import { repairToc } from '../core/toc';
import { getFont } from '../core/fonts';
import { bookCss, layoutKey, rendererAttributes } from '../core/settings';
import type { ReaderSettings, ReadingPosition } from '../core/types';
import { formatTime, t as messages, splitAt, useI18n } from '../i18n';
import { fetchRemotePosition, pushRemotePosition, syncChange } from '../sync/manager';
import { ReadAloud, type ReadAloudProblem, type ReadAloudState } from '../speech/readAloud';
import {
  applyBrightness,
  canSetBrightness,
  clampBrightness,
  currentBrightness,
  stillReading,
  stoppedReading,
  storeBrightness,
  storedBrightness,
} from '../screen';
import { Icon } from './icons';
import { SettingsPanel } from './SettingsPanel';

const SAVE_DELAY = 800;
/** Sending the position to sync waits for the reader to settle on a page, so a page turned by accident is not sent. */
const PUSH_DELAY = 5000;
/** How long a short message (such as "this link leads nowhere") stays. */
const NOTICE_TIME = 4000;

type Panel = 'toc' | 'settings' | null;

/** Taps on these do what they do, not turn the page. */
/** A touch that moved less than this many pixels is a tap, not a swipe. */
const TAP_SLOP = 10;
const TAP_IGNORES = 'a[href], button, input, select, textarea, label, summary, audio, video';

/** Scrolling, only a swipe this near the left edge sets the brightness: share of the width, and at least so many pixels. */
const BRIGHTNESS_EDGE = 0.15;
const BRIGHTNESS_EDGE_MIN = 48;
/** A swipe over this share of the screen's height goes from the dimmest to the brightest. */
const BRIGHTNESS_SPAN = 0.7;
/** How long the brightness stays shown after the finger lifts. */
const BRIGHTNESS_SHOWN = 1000;

/** Lays the book out by the settings; an attribute set even to its old value lays it out again. */
function applySettings(view: View, settings: ReaderSettings, userFontUrl: string | undefined): void {
  for (const [name, value] of Object.entries(rendererAttributes(settings))) {
    if (value === null) view.renderer.removeAttribute(name);
    else if (view.renderer.getAttribute(name) !== value) view.renderer.setAttribute(name, value);
  }
  view.renderer.setStyles?.(bookCss(settings, userFontUrl));
}

interface Props {
  bookId: string;
  settings: ReaderSettings;
  onSettingsChange: (change: Partial<ReaderSettings>) => void;
  onClose: () => void;
}

export function Reader({ bookId, settings, onSettingsChange, onClose }: Props) {
  const t = useI18n();
  const host = useRef<HTMLDivElement>(null);
  const viewRef = useRef<View | null>(null);
  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  /** The chosen user font's file, while the book is open. */
  const [fontUrl, setFontUrl] = useState<string>();
  const fontUrlRef = useRef(fontUrl);
  fontUrlRef.current = fontUrl;

  const [title, setTitle] = useState('');
  const [toc, setToc] = useState<TocItem[]>([]);
  const [chapter, setChapter] = useState('');
  const [fraction, setFraction] = useState(0);
  const [panel, setPanel] = useState<Panel>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  /** A newer place from another device, offered instead of jumped to. */
  const [offer, setOffer] = useState<ReadingPosition | null>(null);
  /** Page numbers, in paginated mode once the first page is laid out. */
  const [page, setPage] = useState<BookPage | null>(null);
  /** A note shown over the text, with the link to it. */
  const [note, setNote] = useState<{ paragraphs: string[]; href: string } | null>(null);
  const noteRef = useRef(note);
  noteRef.current = note;
  /** Where the reader was before following a link or the contents: one click takes them back. */
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  /** Reading aloud, once the book is open. */
  const readAloudRef = useRef<ReadAloud | null>(null);
  const [speech, setSpeech] = useState<ReadAloudState>('stopped');
  const [bookLang, setBookLang] = useState<string>();
  /** The brightness, shown while a swipe sets it. */
  const [shownBrightness, setShownBrightness] = useState<number | null>(null);

  /** After the reader goes somewhere, reading aloud goes on from there. */
  const followed = (moved: Promise<unknown>) => {
    void moved.then(() => readAloudRef.current?.followView());
  };

  /** Goes somewhere in the book, keeping the place being read to come back to. */
  const jump = async (target: string) => {
    const view = viewRef.current;
    if (!view) return;
    const from = view.lastLocation?.cfi;
    setNote(null);
    await view.goTo(target);
    readAloudRef.current?.followView();
    // After a second jump (a link inside a note's chapter), "back" still means the reading place.
    if (from) setReturnTo((current) => current ?? from);
  };

  const goBack = () => {
    const view = viewRef.current;
    if (!view || !returnTo) return;
    setReturnTo(null);
    followed(view.goTo(returnTo));
  };
  const goBackRef = useRef(goBack);
  goBackRef.current = goBack;

  // The phone's Back button: first whatever is open over the text, then the place before a jump, then the library.
  useBackButton(() => {
    if (note) setNote(null);
    else if (panel) setPanel(null);
    else if (returnTo) goBack();
    else onClose();
    return true;
  });

  /** A link in the text: a note opens over the text, a broken link says so, any other goes there. */
  const followLink = async ({ a, href }: LinkDetail) => {
    const view = viewRef.current;
    if (!view) return;
    const target = await findLinkTarget(view.book, href);
    const isNote = looksLikeNoteReference(a);
    const marker = isNote ? markerOfLink(a.textContent ?? '') : null;
    if (target.kind === 'broken') {
      // Books made from PDF: the note may still be in the list of notes, under its number.
      const found = marker ? await findNoteByNumber(view.book, marker) : null;
      const paragraphs = found ? noteText(found.element, marker) : null;
      if (found && paragraphs) {
        const range = found.element.ownerDocument.createRange();
        range.selectNodeContents(found.element);
        setNote({ paragraphs, href: view.getCFI(found.index, range) });
      } else {
        setNotice(messages().reader.brokenLink);
      }
      return;
    }
    if (target.element && isNote) {
      const paragraphs = noteText(target.element, marker);
      if (paragraphs) {
        setNote({ paragraphs, href });
        return;
      }
    }
    await jump(href);
  };
  const followLinkRef = useRef(followLink);
  followLinkRef.current = followLink;

  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_TIME);
    return () => clearTimeout(timer);
  }, [notice]);

  // Open the book once per id; everything inside is torn down on close.
  useEffect(() => {
    let cancelled = false;
    /** Relocations while the book opens are foliate putting us back where we were, not reading. */
    let ready = false;
    /** Why the renderer last moved; 'anchor' is a re-layout keeping the place (resize, font), not reading. */
    let reason = '';
    let latest: ReadingPosition | undefined;
    let pending: ReadingPosition | null = null;
    let unpushed: ReadingPosition | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let pushTimer: ReturnType<typeof setTimeout> | undefined;
    const me = deviceId();
    /** Each section's length, for estimating the pages of chapters not yet laid out. */
    let sizes: number[] = [];
    let counts: PageCounts | null = null;

    const flush = async () => {
      clearTimeout(timer);
      const position = pending;
      pending = null;
      if (position) await savePosition(bookId, position);
    };
    const flushPush = () => {
      clearTimeout(pushTimer);
      if (unpushed) void pushRemotePosition(bookId, unpushed);
      unpushed = null;
    };
    const checkRemote = async () => {
      const remote = await fetchRemotePosition(bookId);
      if (!cancelled && shouldOfferRemote(latest, remote, me)) setOffer(remote ?? null);
    };
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        void flush();
        flushPush();
      } else if (ready) {
        stillReading();
        void checkRemote();
      }
    };
    const onPageHide = () => {
      void flush();
      flushPush();
    };

    const view = document.createElement('foliate-view') as View;
    view.className = 'reader__view';

    /**
     * The screens of the section on screen are counted exactly; the book's total follows from them.
     * Paginated, foliate counts a blank screen on either side; scrolled, a page is a screen's height.
     */
    const updatePage = (detail: RelocateDetail) => {
      const { flow } = settingsRef.current;
      const index = detail.section?.current;
      const { page: rawPage = 0, pages: rawPages = 0 } = view.renderer;
      const paginated = flow === 'paginated';
      const screens = paginated ? rawPages - 2 : rawPages;
      const box = host.current;
      if (view.renderer.localName !== 'foliate-paginator' || index === undefined || screens < 1 || !box) {
        setPage(null);
        return;
      }
      const layout = `${layoutKey(settingsRef.current)}|${box.clientWidth}x${box.clientHeight}`;
      if (counts?.layout !== layout) counts = loadPageCounts(bookId, layout);
      if (counts.screens[index] !== screens) {
        counts.screens[index] = screens;
        savePageCounts(bookId, counts);
      }
      const pageInSection = Math.min(screens, paginated ? rawPage : rawPage + 1);
      setPage(bookPage(sizes, counts.screens, index, pageInSection));
    };

    const onKey = (event: KeyboardEvent) => {
      stillReading();
      if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
      if (event.target instanceof HTMLInputElement) return;
      if (event.key === 'Backspace' || (event.altKey && event.key === 'ArrowLeft')) {
        event.preventDefault();
        goBackRef.current();
        return;
      }
      if (event.altKey) return;
      if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
        event.preventDefault();
        void view.goLeft();
      } else if (event.key === 'ArrowRight' || event.key === 'PageDown' || event.key === ' ') {
        event.preventDefault();
        void view.goRight();
      } else if (event.key === 'Escape') {
        setPanel(null);
        setNote(null);
      }
    };

    /**
     * After a touch ends, foliate slides the page back into place; after a tap that
     * slide would undo the page turn the tap makes. So a tap (a touch that did not
     * move) does not reach foliate, and only the click that follows it turns the page.
     */
    let touchStart: { x: number; y: number } | null = null;
    const onTouchStart = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      touchStart = touch ? { x: touch.screenX, y: touch.screenY } : null;
    };
    const onTouchEnd = (event: TouchEvent) => {
      const { tapToTurn, flow } = settingsRef.current;
      const touch = event.changedTouches[0];
      if (!tapToTurn || flow !== 'paginated' || !touchStart || !touch || event.touches.length > 0) return;
      if (Math.hypot(touch.screenX - touchStart.x, touch.screenY - touchStart.y) < TAP_SLOP) {
        event.stopImmediatePropagation();
      }
    };

    /**
     * A swipe up or down sets the screen's brightness (Android app). With pages, anywhere:
     * up and down turn nothing there. Scrolling, only near the left edge, since elsewhere it
     * scrolls. Until the finger shows which way it goes, foliate does not see it move, so a
     * page under a swipe for brightness stays where it is.
     */
    let brightness = storedBrightness();
    let swipe: { x: number; y: number; from: number | null; kind: 'maybe' | 'brightness' | 'other' } | null = null;
    let hideBrightness: ReturnType<typeof setTimeout> | undefined;
    if (brightness !== null) applyBrightness(brightness);

    const onSwipeStart = (event: TouchEvent) => {
      stillReading();
      swipe = null;
      const touch = event.changedTouches[0];
      const { brightnessSwipe, flow } = settingsRef.current;
      if (!touch || event.touches.length > 1 || !brightnessSwipe || !canSetBrightness()) return;
      if (flow === 'scrolled') {
        const box = host.current?.getBoundingClientRect();
        const x = (event.view?.frameElement?.getBoundingClientRect().left ?? 0) + touch.clientX;
        if (!box || x - box.left > Math.max(BRIGHTNESS_EDGE_MIN, box.width * BRIGHTNESS_EDGE)) return;
      }
      const started = { x: touch.screenX, y: touch.screenY, from: brightness, kind: 'maybe' as const };
      swipe = started;
      // Left to the phone, the brightness may have changed since (by hand, or by the light around).
      if (storedBrightness() === null) {
        void currentBrightness().then((level) => {
          if (storedBrightness() !== null) return;
          brightness = level;
          if (swipe === started) started.from = level;
        });
      }
    };
    const onSwipeMove = (event: TouchEvent) => {
      if (!swipe || swipe.kind === 'other') return;
      const touch = event.changedTouches[0];
      const selection = event.view?.getSelection();
      if (!touch || event.touches.length > 1 || (selection && !selection.isCollapsed)) {
        swipe.kind = 'other';
        return;
      }
      const dx = touch.screenX - swipe.x;
      const dy = touch.screenY - swipe.y;
      if (swipe.kind === 'maybe' && Math.hypot(dx, dy) >= TAP_SLOP) {
        // Clearly up or down; anything else is foliate's, which catches up from where the touch began.
        swipe.kind = Math.abs(dy) > 2 * Math.abs(dx) ? 'brightness' : 'other';
        if (swipe.kind === 'other') return;
      }
      event.preventDefault();
      event.stopImmediatePropagation();
      if (swipe.kind !== 'brightness' || swipe.from === null) return;
      const level = clampBrightness(swipe.from - dy / (window.innerHeight * BRIGHTNESS_SPAN));
      brightness = level;
      applyBrightness(level);
      clearTimeout(hideBrightness);
      setShownBrightness(level);
    };
    const onSwipeEnd = () => {
      if (swipe?.kind === 'brightness' && swipe.from !== null && brightness !== null) {
        storeBrightness(brightness);
        clearTimeout(hideBrightness);
        hideBrightness = setTimeout(() => setShownBrightness(null), BRIGHTNESS_SHOWN);
      }
      swipe = null;
    };
    const addSwipeListeners = (target: EventTarget) => {
      target.addEventListener('touchstart', onSwipeStart as EventListener, { capture: true, passive: true });
      target.addEventListener('touchmove', onSwipeMove as EventListener, { capture: true, passive: false });
      target.addEventListener('touchend', onSwipeEnd, { capture: true });
      target.addEventListener('touchcancel', onSwipeEnd, { capture: true });
    };
    const removeSwipeListeners = (target: EventTarget) => {
      target.removeEventListener('touchstart', onSwipeStart as EventListener, { capture: true });
      target.removeEventListener('touchmove', onSwipeMove as EventListener, { capture: true });
      target.removeEventListener('touchend', onSwipeEnd, { capture: true });
      target.removeEventListener('touchcancel', onSwipeEnd, { capture: true });
    };
    // The margins around the text; each of the book's own pages gets the listeners as it loads.
    const hostElement = host.current;
    if (hostElement) addSwipeListeners(hostElement);

    /** A tap on the text: nearer the left edge turns back, nearer the right one forward. */
    const onTap = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0) return;
      const { tapToTurn, flow } = settingsRef.current;
      if (!tapToTurn || flow !== 'paginated') return;
      const target = event.target as Element | null;
      if (target?.closest?.(TAP_IGNORES)) return;
      const doc = target?.ownerDocument;
      // Selecting text, or a tap that closes the note box, is not turning a page.
      if (doc?.getSelection()?.isCollapsed === false) return;
      if (noteRef.current) {
        setNote(null);
        return;
      }
      const frame = doc?.defaultView?.frameElement;
      const box = host.current?.getBoundingClientRect();
      if (!frame || !box) return;
      const x = frame.getBoundingClientRect().left + event.clientX;
      void (x < box.left + box.width / 2 ? view.goLeft() : view.goRight());
    };

    // foliate would follow every link itself, with no way back but the history it keeps.
    view.addEventListener('link', (event) => {
      event.preventDefault();
      void followLinkRef.current((event as CustomEvent<LinkDetail>).detail);
    });

    view.addEventListener('relocate', (event) => {
      const detail = (event as CustomEvent<RelocateDetail>).detail;
      const frac = Number.isFinite(detail.fraction) ? (detail.fraction as number) : 0;
      setFraction(frac);
      setChapter(detail.tocItem?.label ?? '');
      updatePage(detail);
      if (ready) stillReading();
      if (!ready || reason === 'anchor' || detail.cfi === latest?.cfi) return;
      latest = { cfi: detail.cfi, fraction: frac, updatedAt: Date.now(), deviceId: me };
      pending = latest;
      unpushed = latest;
      setOffer(null);
      clearTimeout(timer);
      timer = setTimeout(flush, SAVE_DELAY);
      clearTimeout(pushTimer);
      pushTimer = setTimeout(flushPush, PUSH_DELAY);
    });
    // Each section of the book is its own document: keys pressed while it has focus land there.
    view.addEventListener('load', (event) => {
      const { doc } = (event as CustomEvent<{ doc: Document }>).detail;
      doc.addEventListener('keydown', onKey);
      doc.addEventListener('click', onTap);
      // Capturing on the document runs before foliate's own listeners there.
      doc.addEventListener('touchstart', onTouchStart, { capture: true, passive: true });
      doc.addEventListener('touchend', onTouchEnd, { capture: true });
      addSwipeListeners(doc);
      markBrokenParagraphs(doc);
    });
    document.addEventListener('keydown', onKey);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);

    (async () => {
      try {
        const [file, position, books] = await Promise.all([getBookFile(bookId), getPosition(bookId), listBooks()]);
        if (cancelled) return;
        if (!file) throw new Error('The book file is missing from storage');
        latest = position;
        setTitle(books.find((b) => b.id === bookId)?.title ?? file.name);

        const book = await openBook(file);
        // Before the view reads it: the chapter name above the text comes from the same list.
        await repairToc(book);
        if (cancelled) return;
        host.current?.append(view);
        await view.open(book);
        if (cancelled) return;
        sizes = view.book.sections.map((section) =>
          section.linear !== 'no' && (section.size ?? 0) > 0 ? (section.size ?? 0) : 0,
        );
        // The view drops the reason when it re-emits the event; a capturing listener on the
        // renderer runs before the view's own, so `reason` is current when 'relocate' reaches us.
        view.renderer.addEventListener(
          'relocate',
          (event) => {
            reason = (event as CustomEvent<{ reason?: string }>).detail.reason ?? '';
          },
          { capture: true },
        );
        applySettings(view, settingsRef.current, fontUrlRef.current);
        setToc(view.book.toc ?? []);
        await view.init({ lastLocation: position?.cfi ?? null, showTextStart: !position });
        if (cancelled) return;
        viewRef.current = view;
        const language = view.book.metadata?.language;
        setBookLang((Array.isArray(language) ? language[0] : language) || view.renderer.getContents()[0]?.doc.documentElement.lang || undefined);
        readAloudRef.current = new ReadAloud(view, () => settingsRef.current, setSpeech, (problem) => setNotice(describeProblem(problem)));
        ready = true;
        stillReading();
        setStatus('ready');
        await checkRemote();
      } catch (error) {
        console.error(error);
        if (!cancelled) setStatus('error');
      }
    })();

    return () => {
      cancelled = true;
      readAloudRef.current?.stop();
      readAloudRef.current = null;
      clearTimeout(pushTimer);
      // Back to the library: a full sync sends the position, takes in what other devices read and renews the shown time.
      void flush().finally(syncChange);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      if (hostElement) removeSwipeListeners(hostElement);
      clearTimeout(hideBrightness);
      stoppedReading();
      // The library keeps the phone's own brightness.
      applyBrightness(null);
      viewRef.current = null;
      try {
        view.close();
      } catch {
        // Closing a view that never finished opening has nothing to release.
      }
      view.remove();
    };
  }, [bookId]);

  // Settings apply to the open book without reopening it.
  useEffect(() => {
    const view = viewRef.current;
    if (view) applySettings(view, settings, fontUrl);
  }, [settings, fontUrl, status]);

  // A user font is kept as a file; the book's pages load it from a URL of its own.
  const userFontId = settings.fontFamily.startsWith('user:') ? settings.fontFamily.slice(5) : null;
  useEffect(() => {
    if (!userFontId) return;
    let cancelled = false;
    let url: string | undefined;
    void getFont(userFontId).then((font) => {
      if (cancelled || !font) return;
      url = URL.createObjectURL(font.file);
      setFontUrl(url);
    });
    return () => {
      cancelled = true;
      setFontUrl(undefined);
      if (url) URL.revokeObjectURL(url);
    };
  }, [userFontId]);

  const togglePanel = (next: Exclude<Panel, null>) => setPanel((current) => (current === next ? null : next));

  const goTo = (href: string) => {
    setPanel(null);
    void jump(href);
  };
  const totalPages = page ? `${page.estimated ? '~' : ''}${page.total}` : '';

  return (
    <div className="reader">
      <header className="reader__bar">
        <button className="icon-button" onClick={onClose} title={t.reader.back} aria-label={t.reader.back}>
          ←
        </button>
        <div className="reader__title">
          <span>{title}</span>
          {chapter && <span className="muted">{chapter}</span>}
        </div>
        <button
          className={`icon-button${panel === 'toc' ? ' is-active' : ''}`}
          onClick={() => togglePanel('toc')}
          disabled={toc.length === 0}
          title={t.reader.toc}
          aria-label={t.reader.toc}
        >
          ☰
        </button>
        {readAloudRef.current?.isAvailable() && (
          <button
            className={`icon-button${speech !== 'stopped' ? ' is-active' : ''}`}
            onClick={() => {
              const reader = readAloudRef.current;
              if (!reader) return;
              if (reader.state === 'stopped') void reader.start();
              else reader.stop();
            }}
            disabled={status !== 'ready'}
            title={speech === 'stopped' ? t.reader.speech.listen : t.reader.speech.stop}
            aria-label={speech === 'stopped' ? t.reader.speech.listen : t.reader.speech.stop}
            aria-pressed={speech !== 'stopped'}
          >
            <Icon name="listen" />
          </button>
        )}
        <button
          className={`icon-button${panel === 'settings' ? ' is-active' : ''}`}
          onClick={() => togglePanel('settings')}
          title={t.reader.settings}
          aria-label={t.reader.settings}
        >
          Aa
        </button>
      </header>

      <main className="reader__body">
        <button className="reader__turn reader__turn--left" onClick={() => void viewRef.current?.goLeft()} aria-label={t.reader.prevPage}>
          ‹
        </button>
        <div className="reader__host" ref={host} />
        <button className="reader__turn reader__turn--right" onClick={() => void viewRef.current?.goRight()} aria-label={t.reader.nextPage}>
          ›
        </button>

        {offer && (
          <div className="offer" role="status">
            <OfferText template={t.reader.offer} percent={Math.round(offer.fraction * 100)} when={formatTime(offer.updatedAt)} />
            <span className="offer__actions">
              <button
                className="button button--primary"
                onClick={() => {
                  if (viewRef.current) followed(viewRef.current.goTo(offer.cfi));
                  setOffer(null);
                }}
              >
                {t.reader.goThere}
              </button>
              <button className="button" onClick={() => setOffer(null)}>
                {t.reader.stayHere}
              </button>
            </span>
          </div>
        )}

        {returnTo && (
          <div className="return">
            <button className="button" onClick={goBack} title={t.reader.returnHint}>
              ↩ {t.reader.returnBack}
            </button>
            <button className="icon-button" onClick={() => setReturnTo(null)} title={t.reader.dismiss} aria-label={t.reader.dismiss}>
              ×
            </button>
          </div>
        )}

        {speech !== 'stopped' && (
          <div className="speech" role="group" aria-label={t.reader.speech.title}>
            <button className="icon-button" onClick={() => readAloudRef.current?.skip(-1)} title={t.reader.speech.prev} aria-label={t.reader.speech.prev}>
              <Icon name="prev" />
            </button>
            <button
              className="icon-button speech__play"
              onClick={() => (speech === 'playing' ? readAloudRef.current?.pause() : readAloudRef.current?.resume())}
              title={speech === 'playing' ? t.reader.speech.pause : t.reader.speech.resume}
              aria-label={speech === 'playing' ? t.reader.speech.pause : t.reader.speech.resume}
            >
              <Icon name={speech === 'playing' ? 'pause' : 'play'} />
            </button>
            <button className="icon-button" onClick={() => readAloudRef.current?.skip(1)} title={t.reader.speech.next} aria-label={t.reader.speech.next}>
              <Icon name="next" />
            </button>
            <button className="icon-button" onClick={() => readAloudRef.current?.stop()} title={t.reader.speech.stop} aria-label={t.reader.speech.stop}>
              <Icon name="stop" />
            </button>
          </div>
        )}

        {shownBrightness !== null && (
          <div className="brightness" role="status" aria-label={t.reader.brightness}>
            ☀ {Math.round(shownBrightness * 100)}%
          </div>
        )}

        {notice && (
          <div className="toast" role="status">
            {notice}
          </div>
        )}

        {note && (
          <>
            <div className="scrim" onClick={() => setNote(null)} />
            <div className="note" role="dialog" aria-label={t.reader.note}>
              <h2>{t.reader.note}</h2>
              <div className="note__text">
                {note.paragraphs.map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
              <div className="note__actions">
                <button className="button" onClick={() => void jump(note.href)}>
                  {t.reader.goToNote}
                </button>
                <button className="button button--primary" onClick={() => setNote(null)} autoFocus>
                  {t.reader.close}
                </button>
              </div>
            </div>
          </>
        )}

        {status === 'loading' && <div className="reader__status">{t.reader.loading}</div>}
        {status === 'error' && (
          <div className="reader__status">
            <p>{t.reader.openFailed}</p>
            <button className="button" onClick={onClose}>
              {t.reader.backToLibrary}
            </button>
          </div>
        )}

        {panel && <div className="scrim" onClick={() => setPanel(null)} />}
        {panel === 'toc' && (
          <aside className="panel panel--left" aria-label={t.reader.toc}>
            <h2>{t.reader.toc}</h2>
            <TocList items={toc} current={chapter} onPick={goTo} untitled={t.reader.untitled} />
          </aside>
        )}
        {panel === 'settings' && (
          <aside className="panel panel--right" aria-label={t.reader.settings}>
            <h2>{t.reader.settings}</h2>
            <SettingsPanel settings={settings} onChange={onSettingsChange} bookLang={bookLang} />
          </aside>
        )}
      </main>

      <footer className="reader__footer">
        <input
          type="range"
          min={0}
          max={1000}
          value={Math.round(fraction * 1000)}
          onChange={(e) => setFraction(Number(e.target.value) / 1000)}
          onPointerUp={(e) => viewRef.current && followed(viewRef.current.goToFraction(Number(e.currentTarget.value) / 1000))}
          onKeyUp={(e) => viewRef.current && followed(viewRef.current.goToFraction(Number(e.currentTarget.value) / 1000))}
          aria-label={t.reader.position}
          disabled={status !== 'ready'}
        />
        {page && (
          <span
            className="reader__pages"
            title={page.estimated ? `${t.reader.pageOf(page.current, totalPages)}. ${t.reader.pagesEstimated}` : undefined}
            aria-label={t.reader.pageOf(page.current, totalPages)}
          >
            {page.current} / {totalPages}
          </span>
        )}
        <span className="reader__percent">{Math.round(fraction * 100)}%</span>
      </footer>
    </div>
  );
}

/** A problem with reading aloud, in words. */
function describeProblem(problem: ReadAloudProblem): string {
  const speech = messages().reader.speech;
  if (problem.kind === 'failed') return speech.failed;
  let language = problem.lang;
  try {
    language = new Intl.DisplayNames([messages().locale], { type: 'language' }).of(problem.lang) ?? problem.lang;
  } catch {
    // An odd language code: show it as it is.
  }
  return speech.noVoiceFor(language);
}

/** The offer's sentence with the percentage in bold, wherever the language puts it. */
function OfferText({ template, percent, when }: { template: string; percent: number; when: string }) {
  const [before, after] = splitAt(template.replace('{when}', when), 'percent');
  return (
    <span>
      {before}
      <strong>{percent}%</strong>
      {after}
    </span>
  );
}

function TocList({
  items,
  current,
  onPick,
  untitled,
}: {
  items: TocItem[];
  current: string;
  onPick: (href: string) => void;
  untitled: string;
}) {
  return (
    <ul className="toc">
      {items.map((item, index) => (
        <li key={`${item.href}-${index}`}>
          <button className={item.label === current ? 'is-active' : ''} onClick={() => onPick(item.href)}>
            {item.label.trim() || untitled}
          </button>
          {item.subitems && item.subitems.length > 0 && <TocList items={item.subitems} current={current} onPick={onPick} untitled={untitled} />}
        </li>
      ))}
    </ul>
  );
}
