import { useEffect } from 'react';

// Switches an open page to a new version of the app. The service worker opens the app from the copy
// it keeps, fetches a new build in the background and takes over at once, but the page on screen
// stays on the old build until it is loaded again. So once the new build has taken over, the page
// reloads itself: at once, or when the last open editor closes.

export interface UpdateEnv {
  worker: Pick<ServiceWorkerContainer, 'controller' | 'addEventListener' | 'getRegistration'>;
  page: Pick<Document, 'visibilityState' | 'addEventListener'>;
  reload: () => void;
}

const openEditors = new Set<symbol>();
let editorClosed = () => {};

/** While a component using this is on screen, a new version waits: a reload would close it. */
export function useHoldUpdate() {
  useEffect(() => holdUpdate(), []);
}

/** Holds a new version back until the returned function is called. */
export function holdUpdate(): () => void {
  const editor = Symbol();
  openEditors.add(editor);
  return () => {
    openEditors.delete(editor);
    // After the change that closed it is finished, in case another editor opens in its place.
    setTimeout(() => editorClosed(), 0);
  };
}

export function watchForNewVersion({ worker, page, reload }: UpdateEnv) {
  // On a first visit the worker takes over a page that already has the build it holds.
  let controlled = worker.controller !== null;
  let ready = false;
  let reloading = false;

  const switchOver = () => {
    if (!ready || reloading || openEditors.size > 0) return;
    reloading = true;
    reload();
  };
  editorClosed = switchOver;

  worker.addEventListener('controllerchange', () => {
    if (controlled) ready = true;
    controlled = true;
    switchOver();
  });

  // The browser looks for a new version only when a page loads. The installed app and a tab left
  // open can go for days without that, so look each time the person comes back to it.
  page.addEventListener('visibilitychange', () => {
    if (page.visibilityState !== 'visible') return;
    worker
      .getRegistration()
      .then((registration) => registration?.update())
      .catch(() => {}); // offline, or mid-deploy: the next look will find it
  });
}
