import { useEffect, useRef, useState } from 'react';
import { FONT_FILE_TYPES, addFont, listFonts, removeFont, type UserFont } from '../core/fonts';
import {
  DEFAULT_SETTINGS,
  EDGE_MARGINS,
  FONT_SIZE_MAX,
  FONT_SIZE_MIN,
  FONT_SIZE_STEP,
  LINE_HEIGHT_MAX,
  LINE_HEIGHT_MIN,
  LINE_HEIGHT_STEP,
  PARAGRAPHS,
  SIDE_MARGINS,
  TEXT_ALIGNS,
  THEMES,
} from '../core/settings';
import { applyBrightness, canSetBrightness, storeBrightness } from '../screen';
import {
  SPEECH_PAUSES,
  SPEECH_PITCH_MAX,
  SPEECH_PITCH_MIN,
  SPEECH_RATE_MAX,
  SPEECH_RATE_MIN,
  SPEECH_STEP,
  langBase,
  voicesFor,
  type Voice,
} from '../core/speech';
import type { Flow, FontFamily, ReaderSettings } from '../core/types';
import { useI18n } from '../i18n';
import { getSpeaker } from '../speech/speaker';

const FLOWS: Flow[] = ['paginated', 'scrolled'];

interface Props {
  settings: ReaderSettings;
  onChange: (change: Partial<ReaderSettings>) => void;
  /** The open book's language, for the voices that can read it. */
  bookLang?: string;
}

/** − value + */
function Stepper({
  label,
  value,
  onLess,
  onMore,
  lessLabel,
  moreLabel,
  lessText = '−',
  moreText = '+',
}: {
  label: string;
  value: string;
  onLess: (() => void) | null;
  onMore: (() => void) | null;
  lessLabel: string;
  moreLabel: string;
  lessText?: string;
  moreText?: string;
}) {
  return (
    <section>
      <h3>{label}</h3>
      <div className="stepper">
        <button className="button" onClick={onLess ?? undefined} disabled={!onLess} aria-label={lessLabel}>
          {lessText}
        </button>
        <span>{value}</span>
        <button className="button" onClick={onMore ?? undefined} disabled={!onMore} aria-label={moreLabel}>
          {moreText}
        </button>
      </div>
    </section>
  );
}

/** Colours that suit reading, offered before the system's own colour picker. */
const BACKGROUNDS = ['#ffffff', '#f6f1e7', '#ede3cc', '#dfe8d8', '#2a2a2a', '#1d2733', '#000000'];
const INKS = ['#000000', '#2b2a28', '#4a3b2a', '#1f3a5f', '#e8dcc0', '#d6d3cd', '#a8d5ba'];

function ColorPicker({
  label,
  otherLabel,
  value,
  swatches,
  onPick,
}: {
  label: string;
  otherLabel: string;
  value: string;
  swatches: string[];
  onPick: (color: string) => void;
}) {
  return (
    <div className="panel__colors">
      <span>{label}</span>
      <div className="swatches" role="group" aria-label={label}>
        {swatches.map((color) => (
          <button
            key={color}
            className={`swatch${value.toLowerCase() === color ? ' is-active' : ''}`}
            style={{ background: color }}
            onClick={() => onPick(color)}
            aria-label={color}
            aria-pressed={value.toLowerCase() === color}
          />
        ))}
        <input
          type="color"
          className="swatch swatch--other"
          value={value}
          onChange={(event) => onPick(event.target.value)}
          aria-label={otherLabel}
          title={otherLabel}
        />
      </div>
    </div>
  );
}

/** The step next to the current one in a list of steps, or null at either end. */
function step<T extends number>(steps: readonly T[], current: T, by: 1 | -1): T | null {
  return steps[steps.indexOf(current) + by] ?? null;
}

/** One more or one less tenth, or null past the end. */
function tenth(value: number, by: 1 | -1, min: number, max: number): number | null {
  const next = Math.round((value + by * SPEECH_STEP) * 10) / 10;
  return next < min - 1e-9 || next > max + 1e-9 ? null : next;
}

export function SettingsPanel({ settings, onChange, bookLang }: Props) {
  const t = useI18n();
  const r = t.reader;
  const [fonts, setFonts] = useState<UserFont[]>([]);
  const [fontError, setFontError] = useState(false);
  const [adding, setAdding] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);

  const speaker = getSpeaker();
  const [voices, setVoices] = useState<Voice[] | null>(null);
  useEffect(() => {
    if (!speaker.isAvailable()) return;
    let cancelled = false;
    void speaker
      .voices()
      .catch(() => [])
      .then((list) => {
        if (!cancelled) setVoices(list);
      });
    return () => {
      cancelled = true;
    };
  }, [speaker]);
  const lang = langBase(bookLang);
  const bookVoices = voices && lang ? voicesFor(voices, lang) : [];

  useEffect(() => {
    let cancelled = false;
    void listFonts().then((list) => {
      if (!cancelled) setFonts(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const onFontFile = async (file: File | undefined) => {
    if (!file) return;
    setFontError(false);
    setAdding(true);
    try {
      const font = await addFont(file);
      setFonts(await listFonts());
      onChange({ fontFamily: `user:${font.id}` });
    } catch (error) {
      console.error(error);
      setFontError(true);
    } finally {
      setAdding(false);
    }
  };

  const chosenUserFont = settings.fontFamily.startsWith('user:')
    ? fonts.find((font) => `user:${font.id}` === settings.fontFamily)
    : undefined;

  const deleteFont = async (font: UserFont) => {
    await removeFont(font.id);
    setFonts(await listFonts());
    if (settings.fontFamily === `user:${font.id}`) onChange({ fontFamily: 'book' });
  };

  const families: { value: FontFamily; label: string; className?: string }[] = [
    { value: 'book', label: r.fonts.book },
    { value: 'serif', label: r.fonts.serif, className: 'choice--serif' },
    { value: 'sans', label: r.fonts.sans, className: 'choice--sans' },
    ...fonts.map((font) => ({ value: `user:${font.id}` as const, label: font.name })),
  ];

  const lineHeight = (by: 1 | -1) => {
    const next = Math.round((settings.lineHeight + by * LINE_HEIGHT_STEP) * 10) / 10;
    return next < LINE_HEIGHT_MIN - 1e-9 || next > LINE_HEIGHT_MAX + 1e-9 ? null : () => onChange({ lineHeight: next });
  };
  const sideMargin = (by: 1 | -1) => {
    const next = step(SIDE_MARGINS, settings.sideMargin as (typeof SIDE_MARGINS)[number], by);
    return next === null ? null : () => onChange({ sideMargin: next });
  };
  const speechStep = (key: 'speechRate' | 'speechPitch', by: 1 | -1, min: number, max: number) => {
    const next = tenth(settings[key], by, min, max);
    return next === null ? null : () => onChange({ [key]: next });
  };
  const edgeMargin = (by: 1 | -1) => {
    const next = step(EDGE_MARGINS, settings.edgeMargin as (typeof EDGE_MARGINS)[number], by);
    return next === null ? null : () => onChange({ edgeMargin: next });
  };

  return (
    <>
      <section>
        <h3>{r.fontFamily}</h3>
        <div className="choices">
          {families.map((family) => (
            <button
              key={family.value}
              className={`choice${family.className ? ` ${family.className}` : ''}${settings.fontFamily === family.value ? ' is-active' : ''}`}
              onClick={() => onChange({ fontFamily: family.value })}
            >
              {family.label}
            </button>
          ))}
          <button
            className="choice"
            onClick={() => fileInput.current?.click()}
            disabled={adding}
            title={r.addFontHint}
          >
            {r.addFont}
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept={FONT_FILE_TYPES}
          hidden
          onChange={(event) => {
            void onFontFile(event.target.files?.[0]);
            event.target.value = '';
          }}
        />
        {fontError && <p className="panel__error">{r.fontFailed}</p>}
        {chosenUserFont && (
          <div className="panel__row">
            <button className="link-button" onClick={() => void deleteFont(chosenUserFont)}>
              {r.removeFont}
            </button>
          </div>
        )}
      </section>

      <Stepper
        label={r.fontSize}
        value={`${settings.fontSize}%`}
        lessText="A−"
        moreText="A+"
        lessLabel={r.smaller}
        moreLabel={r.larger}
        onLess={
          settings.fontSize > FONT_SIZE_MIN
            ? () => onChange({ fontSize: Math.max(FONT_SIZE_MIN, settings.fontSize - FONT_SIZE_STEP) })
            : null
        }
        onMore={
          settings.fontSize < FONT_SIZE_MAX
            ? () => onChange({ fontSize: Math.min(FONT_SIZE_MAX, settings.fontSize + FONT_SIZE_STEP) })
            : null
        }
      />

      <Stepper
        label={r.lineHeight}
        value={settings.lineHeight.toFixed(1)}
        lessLabel={`${r.lineHeight}: ${r.less}`}
        moreLabel={`${r.lineHeight}: ${r.more}`}
        onLess={lineHeight(-1)}
        onMore={lineHeight(1)}
      />

      <section>
        <h3>{r.textAlign}</h3>
        <div className="choices">
          {TEXT_ALIGNS.map((align) => (
            <button
              key={align}
              className={`choice${settings.textAlign === align ? ' is-active' : ''}`}
              onClick={() => onChange({ textAlign: align })}
            >
              {r.aligns[align]}
            </button>
          ))}
        </div>
      </section>

      <section>
        <h3>{r.paragraphs}</h3>
        <div className="choices">
          {PARAGRAPHS.map((style) => (
            <button
              key={style}
              className={`choice${settings.paragraphs === style ? ' is-active' : ''}`}
              onClick={() => onChange({ paragraphs: style })}
            >
              {r.paragraphStyles[style]}
            </button>
          ))}
        </div>
        <label className="panel__row">
          <span>{r.hyphens}</span>
          <input
            type="checkbox"
            checked={settings.hyphens}
            onChange={(event) => onChange({ hyphens: event.target.checked })}
          />
        </label>
      </section>

      <section>
        <h3>{r.theme}</h3>
        <div className="choices">
          {THEMES.map((theme) => (
            <button
              key={theme}
              className={`choice choice--${theme}${settings.theme === theme ? ' is-active' : ''}`}
              onClick={() => onChange({ theme })}
            >
              {r.themes[theme]}
            </button>
          ))}
        </div>
        {settings.theme === 'custom' && (
          <>
            <ColorPicker
              label={r.background}
              otherLabel={r.otherColor}
              value={settings.background}
              swatches={BACKGROUNDS}
              onPick={(background) => onChange({ background })}
            />
            <ColorPicker
              label={r.textColor}
              otherLabel={r.otherColor}
              value={settings.color}
              swatches={INKS}
              onPick={(color) => onChange({ color })}
            />
          </>
        )}
      </section>

      <Stepper
        label={r.sideMargin}
        value={`${settings.sideMargin}%`}
        lessLabel={`${r.sideMargin}: ${r.less}`}
        moreLabel={`${r.sideMargin}: ${r.more}`}
        onLess={sideMargin(-1)}
        onMore={sideMargin(1)}
      />

      <Stepper
        label={r.edgeMargin}
        value={`${settings.edgeMargin}px`}
        lessLabel={`${r.edgeMargin}: ${r.less}`}
        moreLabel={`${r.edgeMargin}: ${r.more}`}
        onLess={edgeMargin(-1)}
        onMore={edgeMargin(1)}
      />

      <section>
        <h3>{r.flow}</h3>
        <div className="choices">
          {FLOWS.map((flow) => (
            <button
              key={flow}
              className={`choice${settings.flow === flow ? ' is-active' : ''}`}
              onClick={() => onChange({ flow })}
            >
              {r.flows[flow]}
            </button>
          ))}
        </div>
        {settings.flow === 'paginated' && (
          <>
            <label className="panel__row">
              <span>{r.tapToTurn}</span>
              <input
                type="checkbox"
                checked={settings.tapToTurn}
                onChange={(event) => onChange({ tapToTurn: event.target.checked })}
              />
            </label>
            <p className="panel__hint">{r.tapToTurnHint}</p>
          </>
        )}
        <label className="panel__row">
          <span>{r.animated}</span>
          <input
            type="checkbox"
            checked={settings.animated}
            onChange={(event) => onChange({ animated: event.target.checked })}
          />
        </label>
        {canSetBrightness() && (
          <>
            <label className="panel__row">
              <span>{r.brightnessSwipe}</span>
              <input
                type="checkbox"
                checked={settings.brightnessSwipe}
                onChange={(event) => onChange({ brightnessSwipe: event.target.checked })}
              />
            </label>
            <p className="panel__hint">{r.brightnessSwipeHint}</p>
            <button
              className="button panel__brightness"
              onClick={() => {
                storeBrightness(null);
                applyBrightness(null);
              }}
            >
              {r.brightnessSystem}
            </button>
          </>
        )}
      </section>

      {settings.flow === 'paginated' && (
        <section>
          <h3>{r.columns}</h3>
          <div className="choices">
            {([1, 2] as const).map((columns) => (
              <button
                key={columns}
                className={`choice${settings.columns === columns ? ' is-active' : ''}`}
                onClick={() => onChange({ columns })}
              >
                {columns === 1 ? r.columnCounts.one : r.columnCounts.two}
              </button>
            ))}
          </div>
          <p className="panel__hint">{r.columnsHint}</p>
        </section>
      )}

      {speaker.isAvailable() && (
        <section>
          <h3>{r.speech.title}</h3>
          {lang && voices && (
            <label className="panel__field">
              <span>{r.speech.voice}</span>
              <select
                value={settings.speechVoices[lang] ?? ''}
                disabled={bookVoices.length === 0}
                onChange={(event) => {
                  const { [lang]: _, ...others } = settings.speechVoices;
                  const id = event.target.value;
                  onChange({ speechVoices: id ? { ...others, [lang]: id } : others });
                }}
              >
                <option value="">{r.speech.voiceAuto}</option>
                {bookVoices.map((voice) => (
                  <option key={voice.id} value={voice.id}>
                    {voice.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {lang && voices && bookVoices.length === 0 && <p className="panel__hint">{r.speech.noVoices}</p>}
          {speaker.installVoices && (
            <div className="panel__row">
              <button className="link-button" onClick={() => void speaker.installVoices?.()}>
                {r.speech.installVoices}
              </button>
            </div>
          )}
        </section>
      )}

      {speaker.isAvailable() && (
        <Stepper
          label={r.speech.rate}
          value={`×${settings.speechRate.toFixed(1)}`}
          lessLabel={`${r.speech.rate}: ${r.less}`}
          moreLabel={`${r.speech.rate}: ${r.more}`}
          onLess={speechStep('speechRate', -1, SPEECH_RATE_MIN, SPEECH_RATE_MAX)}
          onMore={speechStep('speechRate', 1, SPEECH_RATE_MIN, SPEECH_RATE_MAX)}
        />
      )}

      {speaker.isAvailable() && (
        <Stepper
          label={r.speech.pitch}
          value={settings.speechPitch.toFixed(1)}
          lessLabel={`${r.speech.pitch}: ${r.less}`}
          moreLabel={`${r.speech.pitch}: ${r.more}`}
          onLess={speechStep('speechPitch', -1, SPEECH_PITCH_MIN, SPEECH_PITCH_MAX)}
          onMore={speechStep('speechPitch', 1, SPEECH_PITCH_MIN, SPEECH_PITCH_MAX)}
        />
      )}

      {speaker.isAvailable() && (
        <section>
          <h3>{r.speech.pauseLength}</h3>
          <div className="choices">
            {SPEECH_PAUSES.map((pause) => (
              <button
                key={pause}
                className={`choice${settings.speechPause === pause ? ' is-active' : ''}`}
                onClick={() => onChange({ speechPause: pause })}
              >
                {r.speech.pauses[pause]}
              </button>
            ))}
          </div>
          <label className="panel__row">
            <span>{r.speech.dialogue}</span>
            <input
              type="checkbox"
              checked={settings.speechDialogue}
              onChange={(event) => onChange({ speechDialogue: event.target.checked })}
            />
          </label>
          <p className="panel__hint">{r.speech.dialogueHint}</p>
        </section>
      )}

      <button
        className="button panel__reset"
        onClick={() => onChange(DEFAULT_SETTINGS)}
      >
        {r.reset}
      </button>
    </>
  );
}
