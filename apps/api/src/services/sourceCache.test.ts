import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { createTestDatabase, createUnresponsiveDatabase } from '../../test/database.ts';
import type { Logger, SourceError, SourceResult } from '../adapters/http.ts';
import type { Database } from '../db/client.ts';
import { createPendingWrites, type PendingWrites } from '../db/pendingWrites.ts';
import { sourceCache as table } from '../db/schema.ts';
import { cacheTtlMs, createSourceCache, type SourceCacheOptions } from './sourceCache.ts';

const MINUTE = 60_000;
const Payload = z.object({ flow: z.number() });
type Payload = z.infer<typeof Payload>;

const failure: SourceError = { source: 'usgs', kind: 'timeout', message: 'timed out' };
const ok = (data: Payload): SourceResult<Payload> => ({ ok: true, data });
const failed: SourceResult<Payload> = { ok: false, error: failure };

let db: Database;
let close: () => Promise<void>;
let pause: () => () => void;
let writes: PendingWrites;
let clock: Date;
let warn: ReturnType<typeof vi.fn<Logger['warn']>>;

beforeEach(async () => {
  ({ db, close, pause } = await createTestDatabase());
  writes = createPendingWrites({ graceMs: 60_000 }); // settling waits for every write
  clock = new Date('2026-10-26T12:00:00.000Z');
  warn = vi.fn<Logger['warn']>();
});
afterEach(async () => {
  await writes.settle(); // PGlite hangs if it's closed during a query
  await close();
});

const cache = (options: Partial<SourceCacheOptions> = {}) =>
  createSourceCache({ db, logger: { warn }, writes, now: () => clock, ...options });
const advance = (ms: number) => {
  clock = new Date(clock.getTime() + ms);
};
const get = (fetch: () => Promise<SourceResult<Payload>>, c = cache(), key = 'usgs:latest:A') =>
  c.get(key, 10 * MINUTE, Payload, fetch);

describe('source cache', () => {
  it('fetches on a miss, stores the result, and reports it as fresh', async () => {
    const fetch = vi.fn(async () => ok({ flow: 1 }));
    expect(await get(fetch)).toEqual({
      status: 'ok',
      data: { flow: 1 },
      fetchedAt: '2026-10-26T12:00:00.000Z',
      cached: false,
    });
    const [row] = await db.select().from(table);
    expect(row).toMatchObject({ key: 'usgs:latest:A', payload: { flow: 1 } });
    expect(row?.expiresAt.toISOString()).toBe('2026-10-26T12:10:00.000Z');
  });

  it('serves a stored result within its TTL without fetching', async () => {
    const c = cache();
    await get(async () => ok({ flow: 1 }), c);
    advance(9 * MINUTE);
    const fetch = vi.fn(async () => ok({ flow: 2 }));
    expect(await get(fetch, c)).toEqual({
      status: 'ok',
      data: { flow: 1 },
      fetchedAt: '2026-10-26T12:00:00.000Z',
      cached: true,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('refetches once the TTL has passed, counting the expiry instant as expired', async () => {
    const c = cache();
    await get(async () => ok({ flow: 1 }), c);
    advance(10 * MINUTE);
    const result = await get(async () => ok({ flow: 2 }), c);
    expect(result).toMatchObject({ status: 'ok', data: { flow: 2 }, cached: false });
    const [row] = await db.select().from(table);
    expect(row?.payload).toEqual({ flow: 2 });
  });

  it('serves the last result marked stale when the source fails after expiry', async () => {
    const c = cache();
    await get(async () => ok({ flow: 1 }), c);
    advance(30 * MINUTE);
    expect(await get(async () => failed, c)).toEqual({
      status: 'stale',
      data: { flow: 1 },
      fetchedAt: '2026-10-26T12:00:00.000Z',
      error: failure,
    });
  });

  it('returns the error when the source fails and nothing is cached', async () => {
    expect(await get(async () => failed)).toEqual({ status: 'error', error: failure });
    expect(await db.select().from(table)).toEqual([]);
  });

  it('keeps the stale row when a refetch fails, so later requests can still use it', async () => {
    const c = cache();
    await get(async () => ok({ flow: 1 }), c);
    advance(30 * MINUTE);
    await get(async () => failed, c);
    const [row] = await db.select().from(table);
    expect(row?.payload).toEqual({ flow: 1 });
  });

  it('makes one fetch for concurrent requests for the same key', async () => {
    const c = cache();
    let release: (value: SourceResult<Payload>) => void = () => {};
    const fetch = vi.fn(() => new Promise<SourceResult<Payload>>((r) => (release = r)));
    const both = Promise.all([get(fetch, c), get(fetch, c)]);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    release(ok({ flow: 3 }));
    const [a, b] = await both;
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(a).toEqual(b);
    expect(a).toMatchObject({ status: 'ok', data: { flow: 3 } });
  });

  it('does not share fetches across different keys', async () => {
    const c = cache();
    const fetch = vi.fn(async () => ok({ flow: 1 }));
    await Promise.all([get(fetch, c, 'k1'), get(fetch, c, 'k2')]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('fetches again after an in-flight request finishes and its result expires', async () => {
    const c = cache();
    const fetch = vi.fn(async () => ok({ flow: 1 }));
    await get(fetch, c);
    advance(11 * MINUTE);
    await get(fetch, c);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('treats a stored payload that no longer matches the schema as a miss, and logs it', async () => {
    await db.insert(table).values({
      key: 'usgs:latest:A',
      payload: { flow: 'not a number' },
      fetchedAt: clock,
      expiresAt: new Date(clock.getTime() + 10 * MINUTE),
    });
    const fetch = vi.fn(async () => ok({ flow: 4 }));
    expect(await get(fetch)).toMatchObject({ status: 'ok', data: { flow: 4 }, cached: false });
    expect(warn).toHaveBeenCalledWith('cache: stored payload did not match schema; refetching', {
      kind: 'usgs:latest',
    });
  });

  it('logs a database failure without the location in the key or the payload', async () => {
    const c = cache();
    await close();
    const fetch = vi.fn(async () => ok({ flow: 5 }));
    await get(fetch, c, 'nws:point:42.5300,-72.5700');
    expect(warn).toHaveBeenCalledWith('cache: read failed', {
      kind: 'nws:point',
      error: expect.any(String),
    });
    await writes.settle();
    expect(warn).toHaveBeenCalledWith('cache: write failed', {
      kind: 'nws:point',
      error: expect.any(String),
    });
    const logged = JSON.stringify(warn.mock.calls);
    expect(logged).not.toContain('42.53');
    expect(logged).not.toContain('flow');
    ({ db, close } = await createTestDatabase()); // for afterEach
  });

  it('still fetches when the database is unavailable, and logs the failure', async () => {
    const c = cache();
    await close();
    const fetch = vi.fn(async () => ok({ flow: 5 }));
    expect(await get(fetch, c)).toMatchObject({ status: 'ok', data: { flow: 5 }, cached: false });
    expect(warn).toHaveBeenCalledWith('cache: read failed', expect.anything());
    await writes.settle();
    expect(warn).toHaveBeenCalledWith('cache: write failed', expect.anything());
    ({ db, close } = await createTestDatabase()); // for afterEach
  });

  it('fetches within a bounded time when the database stops answering (#122)', async () => {
    const unresponsive = await createUnresponsiveDatabase();
    try {
      const c = cache({ db: unresponsive.db, timeoutMs: 50 });
      const fetch = vi.fn(async () => ok({ flow: 5 }));
      expect(await get(fetch, c)).toMatchObject({ status: 'ok', data: { flow: 5 }, cached: false });
      expect(warn).toHaveBeenCalledWith('cache: read failed', {
        kind: 'usgs:latest',
        error: 'database did not answer within 50 ms',
      });
      await writes.settle();
      expect(warn).toHaveBeenCalledWith('cache: write failed', {
        kind: 'usgs:latest',
        error: 'database did not answer within 50 ms',
      });
    } finally {
      await unresponsive.close();
    }
  });
});

// A database that answers late or never (#166). Patience is a few milliseconds, so these are quick.
describe('source cache with a slow database', () => {
  const never = () => new Promise<SourceResult<Payload>>(() => {});
  const seed = async (flow: number) => {
    await get(async () => ok({ flow }));
    await writes.settle();
  };
  const slowCache = (options: Partial<SourceCacheOptions> = {}) =>
    cache({ patienceMs: 5, ...options });

  it('asks the source once patience runs out, and does not wait for the write', async () => {
    const resume = pause();
    const c = slowCache();
    expect(await get(async () => ok({ flow: 2 }), c)).toMatchObject({
      status: 'ok',
      data: { flow: 2 },
      cached: false,
    });
    expect(warn).toHaveBeenCalledWith('cache: read slow; asking the source without it', {
      kind: 'usgs:latest',
      waitedMs: 5,
    });
    resume();
    await writes.settle();
    expect((await db.select().from(table))[0]?.payload).toEqual({ flow: 2 });
  });

  it('uses a fresh stored result that arrives before the source answers, with its real age', async () => {
    await seed(1);
    advance(MINUTE);
    const resume = pause();
    const fetch = vi.fn(never);
    const result = get(fetch, slowCache());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    resume();
    expect(await result).toEqual({
      status: 'ok',
      data: { flow: 1 },
      fetchedAt: '2026-10-26T12:00:00.000Z',
      cached: true,
    });
  });

  it('ignores an expired stored result that arrives while the source is still answering', async () => {
    await seed(1);
    advance(30 * MINUTE);
    const resume = pause();
    let release: (value: SourceResult<Payload>) => void = () => {};
    const fetch = vi.fn(() => new Promise<SourceResult<Payload>>((r) => (release = r)));
    const result = get(fetch, slowCache());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    resume();
    await db.select().from(table); // the late read has been answered by now
    release(ok({ flow: 2 }));
    expect(await result).toMatchObject({ status: 'ok', data: { flow: 2 }, cached: false });
  });

  it('waits for a late stored result when the source fails, rather than showing an error', async () => {
    await seed(1);
    advance(30 * MINUTE);
    const resume = pause();
    const fetch = vi.fn(async () => failed);
    const result = get(fetch, slowCache());
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    resume();
    expect(await result).toEqual({
      status: 'stale',
      data: { flow: 1 },
      fetchedAt: '2026-10-26T12:00:00.000Z',
      error: failure,
    });
  });

  it('returns the error when the source fails and the database never answers', async () => {
    const resume = pause();
    const c = slowCache({ timeoutMs: 50 });
    expect(await get(async () => failed, c)).toEqual({ status: 'error', error: failure });
    resume();
  });

  it('joins a fetch still under way after a late stored result was served', async () => {
    await seed(1);
    const c = slowCache();
    const resume = pause();
    const fetch = vi.fn(never);
    const first = get(fetch, c);
    await vi.waitFor(() => expect(fetch).toHaveBeenCalled());
    resume();
    await first;
    advance(30 * MINUTE); // expired, so this call needs the source
    void get(fetch, c);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('does not fetch a key again while its result is waiting to be written', async () => {
    const resume = pause();
    const c = slowCache();
    const fetch = vi.fn(async () => ok({ flow: 1 }));
    await get(fetch, c);
    advance(MINUTE);
    expect(await get(fetch, c)).toEqual({
      status: 'ok',
      data: { flow: 1 },
      fetchedAt: '2026-10-26T12:00:00.000Z',
      cached: true,
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    resume();
  });

  it('waits out its patience once while the database is slow, not once per read', async () => {
    const resume = pause();
    const c = slowCache({ patienceMs: 200 });
    const fetch = async () => ok({ flow: 1 });
    await Promise.all([get(fetch, c, 'k1'), get(fetch, c, 'k2')]);
    const started = performance.now();
    await get(fetch, c, 'k3');
    expect(performance.now() - started).toBeLessThan(150);
    expect(warn).toHaveBeenCalledTimes(1);

    // Once the late reads are in, the database is trusted again.
    resume();
    await writes.settle();
    await seed(1);
    const unused = vi.fn(fetch);
    expect(await get(unused, c)).toMatchObject({ cached: true });
    expect(unused).not.toHaveBeenCalled();
  });

  it('does not let a write that was held up replace a newer result', async () => {
    await get(async () => ok({ flow: 2 }));
    await writes.settle();
    advance(-MINUTE); // a result fetched a minute earlier, whose write arrives only now
    const late = vi.fn(async () => ok({ flow: 1 }));
    const resume = pause(); // so the source is asked without the stored result
    await get(late, slowCache());
    expect(late).toHaveBeenCalled();
    resume();
    await writes.settle();
    expect((await db.select().from(table))[0]?.payload).toEqual({ flow: 2 });
  });

  it('never asks the source before the cache has answered when told to wait', async () => {
    await seed(1);
    const resume = pause();
    const fetch = vi.fn(async () => ok({ flow: 2 }));
    const result = slowCache().get('usgs:latest:A', 10 * MINUTE, Payload, fetch, {
      waitForCache: true,
    });
    await new Promise((resolve) => setTimeout(resolve, 30));
    resume();
    expect(await result).toMatchObject({ data: { flow: 1 }, cached: true });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('cacheTtlMs', () => {
  it('matches the TTLs in ARCHITECTURE.md (Caching)', () => {
    expect(cacheTtlMs).toEqual({
      usgsLatest: 10 * MINUTE,
      usgsHistory: 10 * MINUTE,
      nwpsStageFlow: 30 * MINUTE,
      nwsForecast: 30 * MINUTE,
      nwsCurrent: 10 * MINUTE,
      nwsAlerts: 5 * MINUTE,
      nwsPoint: 30 * 24 * 60 * MINUTE,
      gaugeMetadata: 7 * 24 * 60 * MINUTE,
      placeSearch: 30 * 24 * 60 * MINUTE,
      riverShape: 180 * 24 * 60 * MINUTE,
    });
  });
});
