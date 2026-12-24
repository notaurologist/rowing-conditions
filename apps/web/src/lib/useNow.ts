import { useEffect, useState } from 'react';

interface ClockSources {
  page: Pick<EventTarget, 'addEventListener' | 'removeEventListener'>;
  doc: Pick<EventTarget, 'addEventListener' | 'removeEventListener'> & {
    readonly visibilityState: DocumentVisibilityState;
  };
}

/**
 * Calls `tick` every interval, and at once when the page is seen again. Browsers pause timers in
 * a page that is hidden or kept for the back button, so the interval alone can be hours late.
 */
export function watchClock(
  tick: () => void,
  intervalMs: number,
  { page, doc }: ClockSources,
): () => void {
  const onVisibility = () => {
    if (doc.visibilityState === 'visible') tick();
  };
  const onPageShow = () => tick();
  const id = setInterval(tick, intervalMs);
  doc.addEventListener('visibilitychange', onVisibility);
  page.addEventListener('pageshow', onPageShow);
  return () => {
    clearInterval(id);
    doc.removeEventListener('visibilitychange', onVisibility);
    page.removeEventListener('pageshow', onPageShow);
  };
}

/**
 * The clock, or when the data was loaded if that is later. A computer that sleeps with the page
 * visible may send no event on waking, so new data can arrive before the next tick.
 */
export function notBefore(clock: string, loadedAtMs: number): string {
  return loadedAtMs > Date.parse(clock) ? new Date(loadedAtMs).toISOString() : clock;
}

/** The current time. Re-renders each minute so ages ("25 min ago") and stale flags stay current. */
export function useNow(intervalMs = 60_000): string {
  const [now, setNow] = useState(() => new Date().toISOString());
  useEffect(
    () =>
      watchClock(() => setNow(new Date().toISOString()), intervalMs, {
        page: window,
        doc: document,
      }),
    [intervalMs],
  );
  return now;
}
