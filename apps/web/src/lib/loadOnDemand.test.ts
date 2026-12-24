import { describe, expect, it, vi } from 'vitest';
import { loadOnDemand, type ReloadEnv } from './loadOnDemand.ts';

const missing = () => Promise.reject(new Error('Failed to fetch dynamically imported module'));

// The browser tab, which outlives each page: sessionStorage survives a reload.
function tab(env: Partial<ReloadEnv> = {}) {
  const items = new Map<string, string>();
  const reload = vi.fn();
  return {
    reload,
    env: {
      store: {
        getItem: (key: string) => items.get(key) ?? null,
        setItem: (key: string, value: string) => void items.set(key, value),
        removeItem: (key: string) => void items.delete(key),
      },
      hasUnsavedEntry: () => false,
      canReload: async () => true,
      reload,
      ...env,
    },
  };
}

/** 'waiting' when the load neither resolves nor rejects, as when the page is about to reload. */
async function outcome(loading: Promise<unknown>) {
  const settled = loading.then(
    () => 'loaded',
    () => 'failed',
  );
  const later = new Promise((resolve) => setTimeout(() => resolve('waiting'), 10));
  return Promise.race([settled, later]);
}

describe('loadOnDemand', () => {
  it('returns the file without reloading when it loads', async () => {
    const { env, reload } = tab();
    await expect(loadOnDemand('Map', async () => 'map', env)).resolves.toBe('map');
    expect(reload).not.toHaveBeenCalled();
  });

  it('reloads once for a missing file, then reports it if it is still missing', async () => {
    const { env, reload } = tab();
    expect(await outcome(loadOnDemand('Map', missing, env))).toBe('waiting');
    expect(reload).toHaveBeenCalledTimes(1);
    for (let page = 0; page < 5; page++) {
      expect(await outcome(loadOnDemand('Map', missing, env))).toBe('failed');
    }
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('can reload again after a later update, once the file has loaded in between', async () => {
    const { env, reload } = tab();
    await outcome(loadOnDemand('Map', missing, env));
    await outcome(loadOnDemand('Map', async () => 'map', env));
    await outcome(loadOnDemand('Map', missing, env));
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('keeps the count per file, so one map loading does not let the other loop', async () => {
    const { env, reload } = tab();
    for (let page = 0; page < 5; page++) {
      await outcome(loadOnDemand('WindMap', async () => 'map', env));
      await outcome(loadOnDemand('LocationMap', missing, env));
    }
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload over unsaved entries, and can still reload for the file later', async () => {
    let unsaved = true;
    const { env, reload } = tab({ hasUnsavedEntry: () => unsaved });
    expect(await outcome(loadOnDemand('Map', missing, env))).toBe('failed');
    expect(reload).not.toHaveBeenCalled();
    unsaved = false;
    await outcome(loadOnDemand('Map', missing, env));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload over an entry started while it checks the page can load', async () => {
    let unsaved = false;
    const { env, reload } = tab({
      hasUnsavedEntry: () => unsaved,
      canReload: async () => {
        unsaved = true;
        return true;
      },
    });
    expect(await outcome(loadOnDemand('Map', missing, env))).toBe('failed');
    expect(reload).not.toHaveBeenCalled();
  });

  it('does not reload when the page itself could not load, as when offline', async () => {
    const { env, reload } = tab({ canReload: async () => false });
    expect(await outcome(loadOnDemand('Map', missing, env))).toBe('failed');
    expect(reload).not.toHaveBeenCalled();
  });

  it('never reloads when session storage is blocked or drops what is written', async () => {
    const blocked = () => {
      throw new Error('The operation is insecure.');
    };
    const stores: ReloadEnv['store'][] = [
      { getItem: blocked, setItem: blocked, removeItem: blocked },
      { getItem: () => null, setItem: blocked, removeItem: () => {} },
      { getItem: () => null, setItem: () => {}, removeItem: () => {} },
    ];
    for (const store of stores) {
      const { env, reload } = tab({ store });
      expect(await outcome(loadOnDemand('Map', missing, env))).toBe('failed');
      expect(await outcome(loadOnDemand('Map', async () => 'map', env))).toBe('loaded');
      expect(reload).not.toHaveBeenCalled();
    }
  });
});
