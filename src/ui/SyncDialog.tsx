import { useEffect, useRef } from 'react';
import {
  connect,
  disconnect,
  folder,
  googleDrive,
  syncNow,
  useSync,
  type ProviderId,
  type SyncSnapshot,
} from '../sync/manager';

interface Option {
  id: ProviderId | null;
  title: string;
  description: string;
  available: boolean;
  unavailable?: string;
}

export function SyncDialog({ onClose }: { onClose: () => void }) {
  const sync = useSync();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialog.current?.showModal();
    googleDrive.prepare();
  }, []);

  const options: Option[] = [
    {
      id: null,
      title: 'Вимкнено',
      description: 'Книги й місце читання зберігаються лише на цьому пристрої.',
      available: true,
    },
    {
      id: 'google-drive',
      title: 'Google Диск',
      description:
        'Книги й місце читання зберігаються в прихованій папці застосунку на вашому Google Диску. Працює на ПК і на Android: увійдіть в один і той самий обліковий запис Google.',
      available: googleDrive.isAvailable(),
      unavailable:
        'Ще не налаштовано: потрібен Client ID від Google. Як його отримати, описано у файлі .env.example.',
    },
    {
      id: 'folder',
      title: 'Папка на комп’ютері',
      description:
        'Застосунок пише в папку, яку інша програма (Dropbox, OneDrive, Google Диск для ПК, Syncthing) синхронізує з телефоном. На телефоні тоді оберіть той самий сервіс, якщо він тут є.',
      available: folder.isAvailable(),
      unavailable: 'Цей браузер не дає доступу до папок. Підходять Chrome та Edge на комп’ютері.',
    },
  ];

  const busy = sync.status === 'connecting' || sync.status === 'syncing';

  const choose = (id: ProviderId | null) => {
    if (busy || id === sync.providerId) return;
    if (id === null) void disconnect();
    else void connect(id);
  };

  return (
    <dialog ref={dialog} className="dialog" onClose={onClose} onCancel={onClose} aria-labelledby="sync-title">
      <header className="dialog__header">
        <h2 id="sync-title">Синхронізація</h2>
        <button className="icon-button" onClick={() => dialog.current?.close()} aria-label="Закрити">
          ×
        </button>
      </header>
      <p className="muted dialog__lead">
        Оберіть, як передавати книги й місце, де ви зупинились, між комп’ютером і телефоном.
      </p>

      <div className="options" role="radiogroup" aria-label="Спосіб синхронізації">
        {options.map((option) => {
          const selected = option.id === sync.providerId;
          return (
            <button
              key={option.id ?? 'off'}
              role="radio"
              aria-checked={selected}
              className={`option${selected ? ' is-active' : ''}`}
              disabled={!option.available || busy}
              onClick={() => choose(option.id)}
            >
              <span className="option__radio" aria-hidden="true" />
              <span className="option__body">
                <span className="option__title">{option.title}</span>
                <span className="option__text">{option.available ? option.description : option.unavailable}</span>
              </span>
            </button>
          );
        })}
      </div>

      {sync.error && sync.status !== 'needs-auth' && (
        <div className="notice notice--error" role="alert">
          {sync.error}
        </div>
      )}

      {sync.providerId && <ConnectionState sync={sync} />}
    </dialog>
  );
}

function ConnectionState({ sync }: { sync: SyncSnapshot }) {
  const where = sync.providerId === 'folder' ? `Папка «${folder.folderName() ?? '…'}»` : 'Google Диск';
  return (
    <section className="connection">
      <p>
        <strong>{where}</strong>
        <br />
        <span className="muted">{describeStatus(sync)}</span>
      </p>
      {sync.status === 'needs-auth' ? (
        <button className="button button--primary" onClick={() => void connect(sync.providerId!)}>
          {sync.providerId === 'folder' ? 'Дозволити доступ до папки' : 'Увійти в Google знову'}
        </button>
      ) : (
        <button className="button" onClick={() => void syncNow()} disabled={sync.status !== 'idle' && sync.status !== 'error'}>
          {sync.status === 'syncing' ? 'Синхронізую…' : 'Синхронізувати зараз'}
        </button>
      )}
    </section>
  );
}

export function describeStatus(sync: SyncSnapshot): string {
  switch (sync.status) {
    case 'off':
      return 'Синхронізацію вимкнено';
    case 'connecting':
      return 'Підключаю…';
    case 'syncing':
      return 'Синхронізую…';
    case 'needs-auth':
      return sync.providerId === 'folder'
        ? 'Браузер просить знову дозволити доступ до папки'
        : 'Сеанс Google завершився — потрібно увійти знову';
    case 'error':
      return `Помилка: ${sync.error ?? 'невідома'}`;
    case 'idle':
      return sync.lastSyncAt ? `Синхронізовано ${formatTime(sync.lastSyncAt)}` : 'Підключено';
  }
}

export function formatTime(at: number): string {
  const date = new Date(at);
  const today = new Date().toDateString() === date.toDateString();
  return today
    ? `сьогодні о ${date.toLocaleTimeString('uk-UA', { hour: '2-digit', minute: '2-digit' })}`
    : date.toLocaleString('uk-UA', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' });
}
