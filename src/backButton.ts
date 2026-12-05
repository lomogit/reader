import { useEffect, useRef } from 'react';

/**
 * The phone's Back button in the Android app. The app's activity asks the page
 * (window.readerBack) before it closes: the page steps back if it has somewhere
 * to go and says so, otherwise Android leaves the app as usual.
 */

type Handler = () => boolean;

const handlers: Handler[] = [];

/** Steps back once; false when there is nothing left to close. */
export function handleBack(): boolean {
  // An open dialog sits above everything else on the screen.
  const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[open]');
  const dialog = dialogs[dialogs.length - 1];
  if (dialog) {
    dialog.close();
    return true;
  }
  return [...handlers].reverse().some((handler) => handler());
}

/** While mounted, the screen gets a say in what Back does; the most recent one asks first. */
export function useBackButton(handler: Handler): void {
  const current = useRef(handler);
  current.current = handler;
  useEffect(() => {
    const entry: Handler = () => current.current();
    handlers.push(entry);
    return () => {
      handlers.splice(handlers.indexOf(entry), 1);
    };
  }, []);
}

declare global {
  interface Window {
    readerBack?: () => boolean;
  }
}

export function initBackButton(): void {
  window.readerBack = handleBack;
}
