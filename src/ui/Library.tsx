import { Capacitor } from '@capacitor/core';
import { useCallback, useEffect, useRef, useState } from 'react';
import { addBook, listBooks, listPositions, refreshCovers, removeBook } from '../core/library';
import type { BookRecord, ReadingPosition } from '../core/types';
import { LANGUAGES, setLanguage, t as messages, useI18n, useLanguage, type Language } from '../i18n';
import { takeSharedFiles, usePwa } from '../pwa';
import { connect, onLibraryChanged, syncNow, useSync } from '../sync/manager';
import { APP_VERSION } from '../version';
import { SyncDialog, describeStatus } from './SyncDialog';

/**
 * The book files to offer. Android's picker knows files by type, not by name, and it
 * has no type for FB2 (nor for MOBI's cousins): any filter there greys FB2 out. So the
 * app shows every file, and one it cannot open is reported as such.
 * .zip is for FB2 packed as .fb2.zip, the way most FB2 books are shared.
 */
const ACCEPT = Capacitor.isNativePlatform() ? undefined : '.epub,.fb2,.fbz,.zip,.mobi,.azw,.azw3,.cbz,.txt,.docx,application/epub+zip';

interface Props {
  onOpen: (bookId: string) => void;
}

export function Library({ onOpen }: Props) {
  const [books, setBooks] = useState<BookRecord[] | null>(null);
  const [positions, setPositions] = useState<Record<string, ReadingPosition>>({});
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const sync = useSync();
  const { install } = usePwa();
  const t = useI18n();
  const language = useLanguage();

  const refresh = useCallback(async () => {
    const [list, pos] = await Promise.all([listBooks(), listPositions()]);
    setBooks(list);
    setPositions(pos);
  }, []);

  useEffect(() => {
    void refresh();
    // Books added before covers were also taken from the cover page get theirs now.
    void refreshCovers().then((changed) => {
      if (changed) void refresh();
    });
    return onLibraryChanged(() => void refresh());
  }, [refresh]);

  // Books shared to the installed app from another Android app ("Поділитися → Читалка").
  useEffect(() => {
    void takeSharedFiles().then((files) => {
      if (files.length) void addFiles(files);
    });
    // Once, on the first visit to the library: takeSharedFiles empties the queue anyway.
  }, []);

  const addFiles = async (files: Iterable<File>) => {
    setBusy(true);
    setErrors([]);
    const failed: string[] = [];
    for (const file of files) {
      try {
        await addBook(file);
      } catch (error) {
        console.error(error);
        failed.push(file.name);
      }
    }
    setErrors(failed.map((name) => messages().library.openFailed(name)));
    await refresh();
    setBusy(false);
    void syncNow();
  };

  const remove = async (book: BookRecord) => {
    if (!window.confirm(t.library.confirmRemove(book.title))) return;
    await removeBook(book.id);
    await refresh();
    void syncNow();
  };

  return (
    <div
      className={`library${dragging ? ' library--drop' : ''}`}
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        void addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <header className="library__header">
        <h1>
          {t.appName} <span className="version">v{APP_VERSION}</span>
        </h1>
        <div className="library__actions">
          <label className="language" title={t.language}>
            <span className="language__icon" aria-hidden="true">
              🌐
            </span>
            <select value={language} onChange={(e) => void setLanguage(e.target.value as Language)} aria-label={t.language}>
              {LANGUAGES.map((option) => (
                <option key={option.code} value={option.code} lang={option.code}>
                  {option.name}
                </option>
              ))}
            </select>
          </label>
          {install && (
            <button className="button" onClick={() => void install()} title={t.library.installHint}>
              {t.library.install}
            </button>
          )}
          <button
            className={`button sync-button sync-button--${sync.status}`}
            onClick={() => setSyncOpen(true)}
            title={describeStatus(t, sync)}
          >
            <span className="sync-dot" aria-hidden="true" />
            {t.library.sync}
          </button>
          <button className="button button--primary" onClick={() => input.current?.click()} disabled={busy}>
            {busy ? t.library.adding : t.library.addBook}
          </button>
        </div>
        <input
          ref={input}
          type="file"
          accept={ACCEPT}
          multiple
          hidden
          onChange={(e) => {
            const files = Array.from(e.target.files ?? []);
            e.target.value = '';
            if (files.length) void addFiles(files);
          }}
        />
      </header>

      {sync.providerId && (
        <div className={`sync-line${sync.status === 'error' || sync.status === 'needs-auth' ? ' sync-line--warn' : ''}`}>
          <span>
            {sync.providerId === 'folder' ? t.sync.folderShort : t.sync.googleShort} · {describeStatus(t, sync)}
          </span>
          {sync.status === 'needs-auth' && (
            <button className="link-button" onClick={() => void connect(sync.providerId!)}>
              {sync.providerId === 'folder' ? t.sync.reconnectFolderShort : t.sync.reconnectGoogleShort}
            </button>
          )}
        </div>
      )}

      {syncOpen && <SyncDialog onClose={() => setSyncOpen(false)} />}

      {errors.length > 0 && (
        <div className="notice notice--error" role="alert">
          {errors.map((message) => (
            <p key={message}>{message}</p>
          ))}
        </div>
      )}

      {books === null ? null : books.length === 0 ? (
        <div className="empty">
          <p className="empty__title">{t.library.emptyTitle}</p>
          <p>{t.library.emptyText}</p>
          <p className="muted">{t.library.formats}</p>
        </div>
      ) : (
        <ul className="shelf">
          {books.map((book) => (
            <BookCard
              key={book.id}
              book={book}
              position={positions[book.id]}
              onOpen={() => onOpen(book.id)}
              onRemove={() => void remove(book)}
            />
          ))}
        </ul>
      )}
    </div>
  );
}

function BookCard({
  book,
  position,
  onOpen,
  onRemove,
}: {
  book: BookRecord;
  position: ReadingPosition | undefined;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const t = useI18n();
  const cover = useObjectUrl(book.cover);
  const percent = position ? Math.round(position.fraction * 100) : null;

  return (
    <li className="card">
      <button className="card__open" onClick={onOpen} title={t.library.open(book.title)}>
        <div className="card__cover">
          {cover ? (
            <img src={cover} alt="" />
          ) : (
            <span className="card__placeholder">{book.title.slice(0, 1).toUpperCase()}</span>
          )}
        </div>
        <span className="card__title">{book.title}</span>
        {book.author && <span className="card__author">{book.author}</span>}
        <span className="card__progress">
          {percent === null ? t.library.notStarted : t.library.progress(percent)}
          {percent !== null && (
            <span className="bar">
              <span style={{ width: `${percent}%` }} />
            </span>
          )}
        </span>
      </button>
      <button className="card__remove" onClick={onRemove} aria-label={t.library.remove(book.title)} title={t.library.removeShort}>
        ×
      </button>
    </li>
  );
}

function useObjectUrl(blob: Blob | undefined): string | undefined {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return setUrl(undefined);
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url;
}
