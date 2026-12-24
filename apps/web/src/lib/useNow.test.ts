import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { notBefore, watchClock } from './useNow.ts';

class FakeDocument extends EventTarget {
  visibilityState: DocumentVisibilityState = 'visible';
  show(state: DocumentVisibilityState) {
    this.visibilityState = state;
    this.dispatchEvent(new Event('visibilitychange'));
  }
}

describe('watchClock', () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  function watch() {
    const page = new EventTarget();
    const doc = new FakeDocument();
    const tick = vi.fn();
    return { page, doc, tick, stop: watchClock(tick, 60_000, { page, doc }) };
  }

  it('ticks each minute', () => {
    const { tick, stop } = watch();
    vi.advanceTimersByTime(180_000);
    expect(tick).toHaveBeenCalledTimes(3);
    stop();
  });

  it('ticks at once when the page becomes visible, not when it is hidden', () => {
    const { doc, tick, stop } = watch();
    doc.show('hidden');
    expect(tick).not.toHaveBeenCalled();
    doc.show('visible');
    expect(tick).toHaveBeenCalledTimes(1);
    stop();
  });

  it('ticks when the page comes back from the back/forward cache', () => {
    const { page, tick, stop } = watch();
    page.dispatchEvent(new Event('pageshow'));
    expect(tick).toHaveBeenCalledTimes(1);
    stop();
  });

  it('stops everything on cleanup', () => {
    const { page, doc, tick, stop } = watch();
    stop();
    doc.show('visible');
    page.dispatchEvent(new Event('pageshow'));
    vi.advanceTimersByTime(180_000);
    expect(tick).not.toHaveBeenCalled();
  });
});

describe('notBefore', () => {
  const clock = '2026-10-26T12:00:00.000Z';

  it('moves an old clock up to when the data was loaded', () => {
    expect(notBefore(clock, Date.parse('2026-10-26T22:00:00.000Z'))).toBe(
      '2026-10-26T22:00:00.000Z',
    );
  });

  it('keeps the clock when the data is older, or nothing is loaded yet', () => {
    expect(notBefore(clock, Date.parse('2026-10-26T11:00:00.000Z'))).toBe(clock);
    expect(notBefore(clock, 0)).toBe(clock);
  });
});
