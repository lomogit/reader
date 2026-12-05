import { useCallback, useEffect, useRef, useState } from 'react';
import { addBook, listBooks, listPositions, removeBook } from '../core/library';
import type { BookRecord, ReadingPosition } from '../core/types';
import { takeSharedFiles, usePwa } from '../pwa';
import { connect, onLibraryChanged, syncNow, useSync } from '../sync/manager';
import { APP_VERSION } from '../version';
import { SyncDialog, describeStatus } from './SyncDialog';

const ACCEPT = '.epub,.fb2,.fbz,.mobi,.azw,.azw3,.cbz,application/epub+zip';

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

  const refresh = useCallback(async () => {
    const [list, pos] = await Promise.all([listBooks(), listPositions()]);
    setBooks(list);
    setPositions(pos);
  }, []);

  useEffect(() => {
    void refresh();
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
    setErrors(failed.map((name) => `Не вдалося відкрити «${name}»: формат не підтримується або файл пошкоджений.`));
    await refresh();
    setBusy(false);
    void syncNow();
  };

  const remove = async (book: BookRecord) => {
    if (!window.confirm(`Видалити «${book.title}» з бібліотеки? Позицію читання теж буде видалено.`)) return;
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
          Читалка <span className="version">v{APP_VERSION}</span>
        </h1>
        <div className="library__actions">
          {install && (
            <button className="button" onClick={() => void install()} title="Встановити як застосунок на цей пристрій">
              Встановити
            </button>
          )}
          <button
            className={`button sync-button sync-button--${sync.status}`}
            onClick={() => setSyncOpen(true)}
            title={describeStatus(sync)}
          >
            <span className="sync-dot" aria-hidden="true" />
            Синхронізація
          </button>
          <button className="button button--primary" onClick={() => input.current?.click()} disabled={busy}>
            {busy ? 'Додаю…' : '+ Додати книгу'}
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
            {sync.providerId === 'folder' ? 'Папка' : 'Google Диск'} · {describeStatus(sync)}
          </span>
          {sync.status === 'needs-auth' && (
            <button className="link-button" onClick={() => void connect(sync.providerId!)}>
              {sync.providerId === 'folder' ? 'Дозволити доступ' : 'Увійти знову'}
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
          <p className="empty__title">Бібліотека порожня</p>
          <p>Додайте книгу кнопкою вгорі або перетягніть файл сюди.</p>
          <p className="muted">Підтримуються EPUB, FB2, MOBI, AZW3 і CBZ.</p>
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
  const cover = useObjectUrl(book.cover);
  const percent = position ? Math.round(position.fraction * 100) : null;

  return (
    <li className="card">
      <button className="card__open" onClick={onOpen} title={`Відкрити «${book.title}»`}>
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
          {percent === null ? 'Не розпочато' : `Прочитано ${percent}%`}
          {percent !== null && (
            <span className="bar">
              <span style={{ width: `${percent}%` }} />
            </span>
          )}
        </span>
      </button>
      <button className="card__remove" onClick={onRemove} aria-label={`Видалити «${book.title}»`} title="Видалити">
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
