import { Capacitor } from '@capacitor/core';
import { useEffect, useRef } from 'react';
import { formatTime, useI18n, type Messages } from '../i18n';
import {
  connect,
  disconnect,
  folder,
  googleDrive,
  syncNow,
  useSync,
  type ProviderId,
  type SyncErrorInfo,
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
  const t = useI18n();
  const sync = useSync();
  const dialog = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    dialog.current?.showModal();
    googleDrive.prepare();
  }, []);

  const options: Option[] = [
    { id: null, title: t.sync.off.title, description: t.sync.off.text, available: true },
    {
      id: 'google-drive',
      title: t.sync.google.title,
      description: t.sync.google.text,
      available: googleDrive.isAvailable(),
      unavailable: t.sync.google.unavailable,
    },
    {
      id: 'folder',
      title: t.sync.folder.title,
      description: t.sync.folder.text,
      available: folder.isAvailable(),
      unavailable: Capacitor.isNativePlatform() ? t.sync.folder.unavailableApp : t.sync.folder.unavailable,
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
        <h2 id="sync-title">{t.sync.title}</h2>
        <button className="icon-button" onClick={() => dialog.current?.close()} aria-label={t.sync.close}>
          ×
        </button>
      </header>
      <p className="muted dialog__lead">{t.sync.lead}</p>

      <div className="options" role="radiogroup" aria-label={t.sync.method}>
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
          {errorText(t, sync.error)}
        </div>
      )}

      {sync.providerId && <ConnectionState sync={sync} />}
    </dialog>
  );
}

function ConnectionState({ sync }: { sync: SyncSnapshot }) {
  const t = useI18n();
  const where = sync.providerId === 'folder' ? t.sync.folderNamed(folder.folderName() ?? '…') : t.sync.googleShort;
  return (
    <section className="connection">
      <p>
        <strong>{where}</strong>
        <br />
        <span className="muted">{describeStatus(t, sync)}</span>
      </p>
      {sync.status === 'needs-auth' ? (
        <button className="button button--primary" onClick={() => void connect(sync.providerId!)}>
          {sync.providerId === 'folder' ? t.sync.reconnectFolder : t.sync.reconnectGoogle}
        </button>
      ) : (
        <button className="button" onClick={() => void syncNow()} disabled={sync.status !== 'idle' && sync.status !== 'error'}>
          {sync.status === 'syncing' ? t.sync.status.syncing : t.sync.syncNow}
        </button>
      )}
    </section>
  );
}

/** A sync error in the current language, with the service's own words after it if there are any. */
export function errorText(t: Messages, error: SyncErrorInfo): string {
  if (error.code === 'other') return error.detail ?? t.sync.errors.other;
  const message = t.sync.errors[error.code];
  return error.detail ? `${message} (${error.detail})` : message;
}

export function describeStatus(t: Messages, sync: SyncSnapshot): string {
  switch (sync.status) {
    case 'off':
      return t.sync.status.off;
    case 'connecting':
      return t.sync.status.connecting;
    case 'syncing':
      return t.sync.status.syncing;
    case 'needs-auth':
      return sync.providerId === 'folder' ? t.sync.status.needsAuthFolder : t.sync.status.needsAuthGoogle;
    case 'error':
      return t.sync.status.error(sync.error ? errorText(t, sync.error) : t.sync.errors.other);
    case 'idle':
      return sync.lastSyncAt ? t.sync.status.synced(formatTime(sync.lastSyncAt)) : t.sync.status.connected;
  }
}
