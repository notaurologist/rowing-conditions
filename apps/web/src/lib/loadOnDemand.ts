import { useEffect } from 'react';

// Loads a file the page fetches only when it needs it (the maps). After a deploy the service
// worker deletes the old build's files, so a page still running that build can ask for one that
// is gone (#165). Reloading gets the new build. It happens at most once per file until that file
// loads, and never while someone has unsaved entries; otherwise the error is thrown, for an
// ErrorBoundary near the map to show.

export interface ReloadEnv {
  store: Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
  hasUnsavedEntry: () => boolean;
  /** Whether the page itself would load, from the service worker's copy or the network. */
  canReload: () => Promise<boolean>;
  reload: () => void;
}

export async function canReload(): Promise<boolean> {
  try {
    const response = await fetch(window.location.href, {
      cache: 'no-store',
      signal: AbortSignal.timeout(5000),
    });
    return response.ok;
  } catch {
    return false;
  }
}

const unsavedEntries = new Set<symbol>();

/** While `unsaved` is true, a missing file never reloads the page. */
export function useUnsavedEntry(unsaved: boolean) {
  useEffect(() => {
    if (!unsaved) return;
    const entry = Symbol();
    unsavedEntries.add(entry);
    return () => {
      unsavedEntries.delete(entry);
    };
  }, [unsaved]);
}

const browser: ReloadEnv = {
  // Looked up on each call: reading window.sessionStorage throws when storage is blocked.
  store: {
    getItem: (key) => window.sessionStorage.getItem(key),
    setItem: (key, value) => window.sessionStorage.setItem(key, value),
    removeItem: (key) => window.sessionStorage.removeItem(key),
  },
  hasUnsavedEntry: () => unsavedEntries.size > 0,
  canReload,
  reload: () => window.location.reload(),
};

export async function loadOnDemand<T>(
  file: string,
  load: () => Promise<T>,
  env: ReloadEnv = browser,
): Promise<T> {
  const key = `rowing-conditions:reloaded-for:${file}`;
  let loaded: T;
  try {
    loaded = await load();
  } catch (error) {
    if (!(await reloadOnce(key, env))) throw error;
    // The page is about to go, so stay on "Loading map…" instead of flashing an error.
    return new Promise<never>(() => {});
  }
  try {
    // It loaded, so a later update may reload for it again.
    env.store.removeItem(key);
  } catch {
    // Storage is blocked, so nothing was recorded and no automatic reload happens anyway.
  }
  return loaded;
}

async function reloadOnce(key: string, env: ReloadEnv): Promise<boolean> {
  try {
    if (env.hasUnsavedEntry() || env.store.getItem(key) !== null) return false;
    // Without this, reloading offline could swap a working page for the browser's error page.
    if (!(await env.canReload())) return false;
    // Someone may have started typing during the check.
    if (env.hasUnsavedEntry()) return false;
    env.store.setItem(key, 'yes');
    // Reload only if the record was kept, or the next page would not know and could loop.
    if (env.store.getItem(key) === null) return false;
  } catch {
    return false;
  }
  env.reload();
  return true;
}
