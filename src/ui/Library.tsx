import { Capacitor } from '@capacitor/core';
import { useCallback, useEffect, useRef, useState, type DragEvent, type FormEvent } from 'react';
import { useBackButton } from '../backButton';
import {
  addBook,
  createFolder,
  deleteFolder,
  getShelves,
  listBooks,
  listPositions,
  moveToFolder,
  refreshCovers,
  removeBook,
  renameFolder,
  setReading,
} from '../core/library';
import {
  emptyShelves,
  folderOf,
  formatOf,
  formatSize,
  isReading,
  liveFolders,
  SORT_KEYS,
  sortBooks,
  type Folder,
  type Shelves,
  type Sort,
  type SortKey,
} from '../core/shelves';
import type { BookRecord, ReadingPosition } from '../core/types';
import { LANGUAGES, setLanguage, t as messages, useI18n, useLanguage, type Language } from '../i18n';
import { takeSharedFiles, usePwa } from '../pwa';
import { connect, onLibraryChanged, syncNow, useSync } from '../sync/manager';
import { APP_VERSION } from '../version';
import { Icon } from './icons';
import { SyncDialog, describeStatus } from './SyncDialog';

/**
 * The book files to offer. Android's picker knows files by type, not by name, and it
 * has no type for FB2 (nor for MOBI's cousins): any filter there greys FB2 out. So the
 * app shows every file, and one it cannot open is reported as such.
 * .zip is for FB2 packed as .fb2.zip, the way most FB2 books are shared.
 */
const ACCEPT = Capacitor.isNativePlatform() ? undefined : '.epub,.fb2,.fbz,.zip,.mobi,.azw,.azw3,.cbz,.txt,.docx,application/epub+zip';

const SORT_KEY = 'reader.library.sort';
/** What a book card carries when dragged onto a folder. */
const BOOK_DRAG = 'application/x-reader-book';

function loadSort(): Sort {
  try {
    const saved = JSON.parse(localStorage.getItem(SORT_KEY) ?? 'null') as Partial<Sort> | null;
    if (saved && SORT_KEYS.includes(saved.key as SortKey)) return { key: saved.key as SortKey, reversed: !!saved.reversed };
  } catch {
    // A broken value: the default order.
  }
  return { key: 'added', reversed: false };
}

/** The folder open when a book was opened, to come back to it from the book. */
let lastFolder: string | null = null;

type NameDialog = { kind: 'create'; moveBook?: string } | { kind: 'rename'; folder: Folder };

interface Props {
  onOpen: (bookId: string) => void;
}

export function Library({ onOpen }: Props) {
  const [books, setBooks] = useState<BookRecord[] | null>(null);
  const [positions, setPositions] = useState<Record<string, ReadingPosition>>({});
  const [shelves, setShelves] = useState<Shelves>(emptyShelves);
  const [sort, setSort] = useState<Sort>(loadSort);
  const [folderId, setFolderId] = useState<string | null>(lastFolder);
  const [actionsFor, setActionsFor] = useState<BookRecord | null>(null);
  const [nameDialog, setNameDialog] = useState<NameDialog | null>(null);
  const [busy, setBusy] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [syncOpen, setSyncOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const sync = useSync();
  const { install } = usePwa();
  const t = useI18n();

  const refresh = useCallback(async () => {
    const [list, pos, arranged] = await Promise.all([listBooks(), listPositions(), getShelves()]);
    setBooks(list);
    setPositions(pos);
    setShelves(arranged);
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

  // A folder deleted (here or on another device) closes.
  const folder = folderId ? shelves.folders[folderId] : undefined;
  const openFolder = folder && !folder.deleted ? folder : undefined;
  useEffect(() => {
    lastFolder = openFolder ? openFolder.id : null;
  }, [openFolder]);

  useBackButton(() => {
    if (!openFolder) return false;
    setFolderId(null);
    return true;
  });

  /** After any change to the library: show it, and tell the other devices. */
  const changed = async () => {
    await refresh();
    void syncNow();
  };

  const addFiles = async (files: Iterable<File>) => {
    setBusy(true);
    setErrors([]);
    const failed: string[] = [];
    const added: string[] = [];
    for (const file of files) {
      try {
        added.push((await addBook(file)).id);
      } catch (error) {
        console.error(error);
        failed.push(file.name);
      }
    }
    // Books added inside a folder go into it.
    if (openFolder && added.length) await moveToFolder(added, openFolder.id);
    setErrors(failed.map((name) => messages().library.openFailed(name)));
    setBusy(false);
    await changed();
  };

  const remove = async (book: BookRecord) => {
    if (!window.confirm(t.library.confirmRemove(book.title))) return;
    setActionsFor(null);
    await removeBook(book.id);
    await changed();
  };

  const changeSort = (next: Sort) => {
    setSort(next);
    localStorage.setItem(SORT_KEY, JSON.stringify(next));
  };

  const saveName = async (name: string) => {
    const dialog = nameDialog;
    setNameDialog(null);
    if (!dialog || !name.trim()) return;
    if (dialog.kind === 'rename') {
      await renameFolder(dialog.folder.id, name);
    } else {
      const created = await createFolder(name);
      if (dialog.moveBook) await moveToFolder([dialog.moveBook], created.id);
    }
    await changed();
  };

  const removeFolder = async (target: Folder) => {
    if (!window.confirm(t.library.confirmDeleteFolder(target.name))) return;
    await deleteFolder(target.id);
    setFolderId(null);
    await changed();
  };

  const dropOnFolder = async (target: Folder, event: DragEvent) => {
    const bookId = event.dataTransfer.getData(BOOK_DRAG);
    if (!bookId) return;
    event.preventDefault();
    event.stopPropagation();
    await moveToFolder([bookId], target.id);
    await changed();
  };

  const sorted = books ? sortBooks(books, sort, t.locale) : [];
  const inView = openFolder ? sorted.filter((book) => folderOf(shelves, book.id) === openFolder.id) : sorted;
  const reading = inView.filter((book) => isReading(shelves, book.id));
  // At the top level: what is in no folder; in a folder: all of it. Books being read are shown above, not twice.
  const rest = inView.filter((book) => !isReading(shelves, book.id) && (openFolder || !folderOf(shelves, book.id)));
  const folders = openFolder ? [] : liveFolders(shelves, t.locale);
  const countIn = (id: string) => sorted.filter((book) => folderOf(shelves, book.id) === id).length;

  const card = (book: BookRecord) => (
    <BookCard
      key={book.id}
      book={book}
      position={positions[book.id]}
      locale={t.locale}
      onOpen={() => onOpen(book.id)}
      onActions={() => setActionsFor(book)}
    />
  );

  return (
    <div
      className={`library${dragging ? ' library--drop' : ''}`}
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes('Files')) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setDragging(false);
      }}
      onDrop={(e) => {
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        setDragging(false);
        void addFiles(Array.from(e.dataTransfer.files));
      }}
    >
      <header className="library__header">
        <h1>{t.appName}</h1>
        <LibraryMenu
          busy={busy}
          onAddBook={() => input.current?.click()}
          onSync={() => setSyncOpen(true)}
          onInstall={install ? () => void install() : undefined}
        />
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
          <p>
            <button className="button button--primary" onClick={() => input.current?.click()} disabled={busy}>
              {busy ? t.library.adding : t.library.addBook}
            </button>
          </p>
          <p className="muted">{t.library.formats}</p>
        </div>
      ) : (
        <>
          <div className="toolbar">
            {openFolder ? (
              <div className="toolbar__folder">
                <button className="button" onClick={() => setFolderId(null)}>
                  ← {t.library.allBooks}
                </button>
                <h2>{openFolder.name}</h2>
                <button className="link-button" onClick={() => setNameDialog({ kind: 'rename', folder: openFolder })}>
                  {t.library.renameFolder}
                </button>
                <button className="link-button link-button--danger" onClick={() => void removeFolder(openFolder)}>
                  {t.library.deleteFolder}
                </button>
              </div>
            ) : (
              <button className="button" onClick={() => setNameDialog({ kind: 'create' })}>
                + {t.library.newFolder}
              </button>
            )}
            <div className="toolbar__sort">
              <label className="select">
                <span className="visually-hidden">{t.library.sort}</span>
                <select
                  value={sort.key}
                  onChange={(e) => changeSort({ key: e.target.value as SortKey, reversed: false })}
                  title={t.library.sort}
                >
                  {SORT_KEYS.map((key) => (
                    <option key={key} value={key}>
                      {t.library.sorts[key]}
                    </option>
                  ))}
                </select>
              </label>
              <button
                className={`icon-button${sort.reversed ? ' is-active' : ''}`}
                onClick={() => changeSort({ ...sort, reversed: !sort.reversed })}
                aria-pressed={sort.reversed}
                aria-label={t.library.reverse}
                title={t.library.reverse}
              >
                {sort.reversed ? '↑' : '↓'}
              </button>
            </div>
          </div>

          {reading.length > 0 && (
            <section className="shelf-group">
              <h2 className="shelf-group__title">
                <Icon name="bookmark" /> {t.library.readingNow}
              </h2>
              <ul className="shelf">{reading.map(card)}</ul>
            </section>
          )}

          {(folders.length > 0 || rest.length > 0) && (
            <section className="shelf-group">
              {reading.length > 0 && <h2 className="shelf-group__title">{openFolder ? t.library.otherBooks : t.library.library}</h2>}
              <ul className="shelf">
                {folders.map((item) => (
                  <FolderCard
                    key={item.id}
                    folder={item}
                    count={countIn(item.id)}
                    onOpen={() => setFolderId(item.id)}
                    onDrop={(event) => void dropOnFolder(item, event)}
                  />
                ))}
                {rest.map(card)}
              </ul>
            </section>
          )}

          {openFolder && inView.length === 0 && <p className="empty-folder muted">{t.library.emptyFolder}</p>}
        </>
      )}

      {actionsFor && (
        <BookActions
          book={actionsFor}
          shelves={shelves}
          onClose={() => setActionsFor(null)}
          onReading={async (value) => {
            setActionsFor(null);
            await setReading(actionsFor.id, value);
            await changed();
          }}
          onMove={async (target) => {
            setActionsFor(null);
            await moveToFolder([actionsFor.id], target);
            await changed();
          }}
          onNewFolder={() => {
            setActionsFor(null);
            setNameDialog({ kind: 'create', moveBook: actionsFor.id });
          }}
          onRemove={() => void remove(actionsFor)}
        />
      )}

      {nameDialog && (
        <FolderNameDialog
          initial={nameDialog.kind === 'rename' ? nameDialog.folder.name : ''}
          title={nameDialog.kind === 'rename' ? t.library.renameFolder : t.library.newFolder}
          onSave={(name) => void saveName(name)}
          onClose={() => setNameDialog(null)}
        />
      )}
    </div>
  );
}

/**
 * What the library does besides showing books, behind one button by the app's name:
 * adding books, sync, the language, installing, and which version this is.
 */
function LibraryMenu({
  busy,
  onAddBook,
  onSync,
  onInstall,
}: {
  busy: boolean;
  onAddBook: () => void;
  onSync: () => void;
  onInstall: (() => void) | undefined;
}) {
  const t = useI18n();
  const language = useLanguage();
  const sync = useSync();
  const [open, setOpen] = useState(false);
  const attention = sync.status === 'error' || sync.status === 'needs-auth';

  useBackButton(() => {
    if (!open) return false;
    setOpen(false);
    return true;
  });

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  /** An item that does its thing and closes the menu. */
  const act = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <div className="app-menu">
      <button
        className={`icon-button app-menu__toggle${open ? ' is-active' : ''}`}
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label={t.library.menu}
        title={t.library.menu}
      >
        <Icon name="settings" />
        {(attention || busy) && <span className={`app-menu__badge${attention ? ' is-warn' : ''}`} aria-hidden="true" />}
      </button>
      {open && (
        <>
          <div className="app-menu__scrim" onClick={() => setOpen(false)} />
          <div className="app-menu__panel" role="menu" aria-label={t.library.menu}>
            <button className="button button--primary app-menu__add" role="menuitem" onClick={act(onAddBook)} disabled={busy}>
              {busy ? t.library.adding : t.library.addBook}
            </button>
            <button className={`menu__item sync-button--${sync.status}`} role="menuitem" onClick={act(onSync)}>
              <span className="app-menu__icon" aria-hidden="true">
                <span className="sync-dot" />
              </span>
              <span className="app-menu__text">
                {t.library.sync}
                <span className="app-menu__hint">{describeStatus(t, sync)}</span>
              </span>
            </button>
            <label className="menu__item app-menu__language">
              <span className="app-menu__icon" aria-hidden="true">
                🌐
              </span>
              <span className="visually-hidden">{t.language}</span>
              <select value={language} onChange={(e) => void setLanguage(e.target.value as Language)} aria-label={t.language}>
                {LANGUAGES.map((option) => (
                  <option key={option.code} value={option.code} lang={option.code}>
                    {option.name}
                  </option>
                ))}
              </select>
            </label>
            {onInstall && (
              <button className="menu__item" role="menuitem" onClick={act(onInstall)} title={t.library.installHint}>
                <span className="app-menu__icon" aria-hidden="true">
                  ⤓
                </span>
                {t.library.install}
              </button>
            )}
            <p className="app-menu__version">{t.library.version(APP_VERSION)}</p>
          </div>
        </>
      )}
    </div>
  );
}

function BookCard({
  book,
  position,
  locale,
  onOpen,
  onActions,
}: {
  book: BookRecord;
  position: ReadingPosition | undefined;
  locale: string;
  onOpen: () => void;
  onActions: () => void;
}) {
  const t = useI18n();
  const cover = useObjectUrl(book.cover);
  const percent = position ? Math.round(position.fraction * 100) : null;

  return (
    <li className="card">
      <button
        className="card__open"
        onClick={onOpen}
        title={t.library.open(book.title)}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(BOOK_DRAG, book.id);
          e.dataTransfer.effectAllowed = 'move';
        }}
      >
        <div className="card__cover">
          {cover ? (
            <img src={cover} alt="" draggable={false} />
          ) : (
            <span className="card__placeholder">{book.title.slice(0, 1).toUpperCase()}</span>
          )}
        </div>
        <span className="card__title">{book.title}</span>
        {book.author && <span className="card__author">{book.author}</span>}
        <span className="card__meta">
          {[formatOf(book.fileName), formatSize(book.size, locale)].filter(Boolean).join(' · ')}
        </span>
        <span className="card__progress">
          {percent === null ? t.library.notStarted : t.library.progress(percent)}
          {percent !== null && (
            <span className="bar">
              <span style={{ width: `${percent}%` }} />
            </span>
          )}
        </span>
      </button>
      <button className="card__menu" onClick={onActions} aria-label={t.library.actions(book.title)} title={t.library.actionsShort}>
        <Icon name="more" />
      </button>
    </li>
  );
}

function FolderCard({
  folder,
  count,
  onOpen,
  onDrop,
}: {
  folder: Folder;
  count: number;
  onOpen: () => void;
  onDrop: (event: DragEvent) => void;
}) {
  const t = useI18n();
  const [over, setOver] = useState(false);
  return (
    <li className={`card card--folder${over ? ' is-over' : ''}`}>
      <button
        className="card__open"
        onClick={onOpen}
        title={t.library.openFolder(folder.name)}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(BOOK_DRAG)) return;
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false);
          onDrop(e);
        }}
      >
        <div className="card__cover">
          <Icon name="folder" />
          <span className="card__count">{count}</span>
        </div>
        <span className="card__title">{folder.name}</span>
      </button>
    </li>
  );
}

function BookActions({
  book,
  shelves,
  onClose,
  onReading,
  onMove,
  onNewFolder,
  onRemove,
}: {
  book: BookRecord;
  shelves: Shelves;
  onClose: () => void;
  onReading: (reading: boolean) => Promise<void>;
  onMove: (folderId: string | undefined) => Promise<void>;
  onNewFolder: () => void;
  onRemove: () => void;
}) {
  const t = useI18n();
  const dialog = useModal();
  const reading = isReading(shelves, book.id);
  const current = folderOf(shelves, book.id);
  const folders = liveFolders(shelves, t.locale);

  return (
    <dialog ref={dialog} className="dialog" onClose={onClose} onCancel={onClose} aria-labelledby="book-actions-title">
      <header className="dialog__header">
        <h2 id="book-actions-title" className="dialog__title">
          {book.title}
        </h2>
        <button className="icon-button" onClick={() => dialog.current?.close()} aria-label={t.reader.close}>
          ×
        </button>
      </header>

      <div className="menu">
        <button className="menu__item" onClick={() => void onReading(!reading)}>
          <Icon name="bookmark" />
          {reading ? t.library.removeFromReading : t.library.addToReading}
        </button>
      </div>

      <h3 className="menu__heading">{t.library.moveToFolder}</h3>
      <div className="options" role="radiogroup" aria-label={t.library.moveToFolder}>
        {[{ id: undefined, name: t.library.noFolder }, ...folders].map((item) => {
          const selected = item.id === current;
          return (
            <button
              key={item.id ?? 'none'}
              role="radio"
              aria-checked={selected}
              className={`option option--compact${selected ? ' is-active' : ''}`}
              onClick={() => (selected ? dialog.current?.close() : void onMove(item.id))}
            >
              <span className="option__radio" aria-hidden="true" />
              <span className="option__title">{item.name}</span>
            </button>
          );
        })}
        <button className="option option--compact" onClick={onNewFolder}>
          <span className="option__plus" aria-hidden="true">
            +
          </span>
          <span className="option__title">{t.library.newFolder}</span>
        </button>
      </div>

      <div className="menu">
        <button className="menu__item menu__item--danger" onClick={onRemove} aria-label={t.library.remove(book.title)}>
          <span className="menu__icon" aria-hidden="true">
            ×
          </span>
          {t.library.removeShort}
        </button>
      </div>
    </dialog>
  );
}

function FolderNameDialog({
  title,
  initial,
  onSave,
  onClose,
}: {
  title: string;
  initial: string;
  onSave: (name: string) => void;
  onClose: () => void;
}) {
  const t = useI18n();
  const dialog = useModal();
  const [name, setName] = useState(initial);
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) onSave(name);
  };

  return (
    <dialog ref={dialog} className="dialog dialog--small" onClose={onClose} onCancel={onClose} aria-labelledby="folder-name-title">
      <form onSubmit={submit}>
        <h2 id="folder-name-title" className="dialog__title">
          {title}
        </h2>
        <label className="field">
          <span>{t.library.folderName}</span>
          <input value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus required />
        </label>
        <div className="dialog__actions">
          <button type="button" className="button" onClick={() => dialog.current?.close()}>
            {t.library.cancel}
          </button>
          <button type="submit" className="button button--primary" disabled={!name.trim()}>
            {t.library.save}
          </button>
        </div>
      </form>
    </dialog>
  );
}

/** A <dialog> shown as modal once mounted. */
function useModal() {
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  return dialog;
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
