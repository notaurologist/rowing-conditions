import { describe, expect, it, vi } from 'vitest';
import { holdUpdate, type UpdateEnv, watchForNewVersion } from './appUpdate.ts';

// A page whose service worker already controls it, unless `firstVisit`.
function open({ firstVisit = false, update = vi.fn(async () => {}) } = {}) {
  const worker = Object.assign(new EventTarget(), {
    controller: firstVisit ? null : {},
    getRegistration: async () => ({ update }),
  });
  const page = Object.assign(new EventTarget(), { visibilityState: 'visible' });
  const reload = vi.fn();
  watchForNewVersion({ worker, page, reload } as unknown as UpdateEnv);
  return {
    reload,
    update,
    newWorker: () => worker.dispatchEvent(new Event('controllerchange')),
    show: (state: string) => {
      page.visibilityState = state;
      page.dispatchEvent(new Event('visibilitychange'));
    },
  };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 5));

describe('watchForNewVersion', () => {
  it('reloads once when a new version takes over', () => {
    const { reload, newWorker } = open();
    expect(reload).not.toHaveBeenCalled();
    newWorker();
    newWorker();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload on a first visit, but does for a later version', () => {
    const { reload, newWorker } = open({ firstVisit: true });
    newWorker();
    expect(reload).not.toHaveBeenCalled();
    newWorker();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('waits until every open editor is closed', async () => {
    const { reload, newWorker } = open();
    const closeFirst = holdUpdate();
    const closeSecond = holdUpdate();
    newWorker();
    closeFirst();
    await settle();
    expect(reload).not.toHaveBeenCalled();
    closeSecond();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps waiting when one editor opens as another closes', async () => {
    const { reload, newWorker } = open();
    const closeFirst = holdUpdate();
    newWorker();
    closeFirst();
    const closeSecond = holdUpdate();
    await settle();
    expect(reload).not.toHaveBeenCalled();
    closeSecond();
    await settle();
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('does not reload when an editor closes and there is no new version', async () => {
    const { reload } = open();
    holdUpdate()();
    await settle();
    expect(reload).not.toHaveBeenCalled();
  });

  it('looks for a new version when the person comes back, not when they leave', async () => {
    const { update, show } = open();
    show('hidden');
    await settle();
    expect(update).not.toHaveBeenCalled();
    show('visible');
    await settle();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it('carries on when looking fails, as when offline', async () => {
    const { reload, show } = open({ update: vi.fn(() => Promise.reject(new Error('offline'))) });
    show('visible');
    await settle();
    expect(reload).not.toHaveBeenCalled();
  });
});
