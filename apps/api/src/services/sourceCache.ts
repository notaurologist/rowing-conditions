import { eq, lte } from 'drizzle-orm';
import type { z } from 'zod';
import {
  describeError,
  type Logger,
  type SourceError,
  type SourceResult,
} from '../adapters/http.ts';
import { DATABASE_TIMEOUT_MS, type Database, withTimeout } from '../db/client.ts';
import type { PendingWrites } from '../db/pendingWrites.ts';
import { sourceCache } from '../db/schema.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

// Starting values from ARCHITECTURE.md (Caching); tune later. nwsCurrent and usgsHistory follow
// the observation cadence of their sources.
export const cacheTtlMs = {
  usgsLatest: 10 * MINUTE,
  usgsHistory: 10 * MINUTE,
  nwpsStageFlow: 30 * MINUTE,
  nwsForecast: 30 * MINUTE,
  nwsCurrent: 10 * MINUTE,
  nwsAlerts: 5 * MINUTE,
  nwsPoint: 30 * DAY,
  gaugeMetadata: 7 * DAY,
  placeSearch: 30 * DAY,
  riverShape: 180 * DAY, // banks and islands rarely move, and USGS updates its maps slowly
} as const;

// How long a request waits for a cache read before asking the source as well. An awake database
// answers in milliseconds; one waking up can take seconds, longer than the sources do (#166).
export const CACHE_PATIENCE_MS = 500;

export type CachedResult<T> =
  | { status: 'ok'; data: T; fetchedAt: string; cached: boolean }
  | { status: 'stale'; data: T; fetchedAt: string; error: SourceError } // source failed; last result
  | { status: 'error'; error: SourceError }; // source failed and nothing is cached

export interface SourceCache {
  // Serves a fresh stored result, or fetches, stores, and returns a new one. If the fetch fails,
  // serves the last stored result marked stale. Concurrent calls for one key share one fetch.
  // When the database is slow to answer, the fetch starts without it: a fresh stored result that
  // arrives before the source answers is still used, and a failed fetch still waits for the last
  // stored result.
  get<T>(
    key: string,
    ttlMs: number,
    schema: z.ZodType<T>,
    fetch: () => Promise<SourceResult<T>>,
    options?: { waitForCache?: boolean }, // never fetch before the cache has answered or failed
  ): Promise<CachedResult<T>>;
}

// A key's source and kind, such as 'nws:point', for logging. The rest of a key can be a location
// (coordinates or place search text), which recorded warnings never hold.
export function keyKind(key: string): string {
  return key.split(':').slice(0, 2).join(':');
}

export interface SourceCacheOptions {
  db: Database;
  logger: Logger;
  writes: PendingWrites;
  now?: () => Date;
  timeoutMs?: number; // per database call; past it, the call counts as failed
  patienceMs?: number; // how long a read may take before the source is asked too
}

interface Stored<T> {
  data: T;
  fetchedAt: Date;
  expiresAt: Date;
}

type Fetched<T> = { ok: true; stored: Stored<T> } | { ok: false; error: SourceError };

const fromCache = <T>({ data, fetchedAt }: Stored<T>): CachedResult<T> => ({
  status: 'ok',
  data,
  fetchedAt: fetchedAt.toISOString(),
  cached: true,
});

export function createSourceCache({
  db,
  logger,
  writes,
  now = () => new Date(),
  timeoutMs = DATABASE_TIMEOUT_MS,
  patienceMs = CACHE_PATIENCE_MS,
}: SourceCacheOptions): SourceCache {
  const inFlight = new Map<string, Promise<CachedResult<unknown>>>();
  // Source fetches under way. One can outlast the call that started it, when a late cache read
  // answers first, and the next call for the key then joins it.
  const fetching = new Map<string, Promise<Fetched<unknown>>>();
  // Results fetched but not yet in the database, so a later call in the same request finds them.
  const unwritten = new Map<string, Stored<unknown>>();
  // Reads that have run out of patience and still have no answer. While there are any, the
  // database is known to be slow, and further reads don't each wait again.
  let overdueReads = 0;

  const isFresh = (stored: Stored<unknown>) => stored.expiresAt.getTime() > now().getTime();

  async function read<T>(key: string, schema: z.ZodType<T>): Promise<Stored<T> | undefined> {
    try {
      const [row] = await withTimeout(
        db.select().from(sourceCache).where(eq(sourceCache.key, key)),
        timeoutMs,
      );
      if (row === undefined) return undefined;
      const parsed = schema.safeParse(row.payload);
      if (!parsed.success) {
        logger.warn('cache: stored payload did not match schema; refetching', {
          kind: keyKind(key),
        });
        return undefined;
      }
      return { data: parsed.data, fetchedAt: row.fetchedAt, expiresAt: row.expiresAt };
    } catch (error) {
      // The cache is an optimization: without it, fetch directly.
      logger.warn('cache: read failed', { kind: keyKind(key), error: describeError(error) });
      return undefined;
    }
  }

  async function write(key: string, { data, fetchedAt, expiresAt }: Stored<unknown>) {
    const row = { payload: data, fetchedAt, expiresAt };
    try {
      await withTimeout(
        db
          .insert(sourceCache)
          .values({ key, ...row })
          .onConflictDoUpdate({
            target: sourceCache.key,
            set: row,
            // A write that was held up never replaces a newer result.
            setWhere: lte(sourceCache.fetchedAt, fetchedAt),
          }),
        timeoutMs,
      );
    } catch (error) {
      logger.warn('cache: write failed', { kind: keyKind(key), error: describeError(error) });
    }
  }

  // Resolves true once the read has answered or failed, or false when patience runs out first.
  async function answersInTime(reading: Promise<unknown>, key: string): Promise<boolean> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const waitMs = overdueReads > 0 ? 0 : patienceMs;
    const outOfPatience = new Promise<false>((resolve) => {
      timer = setTimeout(() => resolve(false), waitMs);
    });
    const answered = await Promise.race([reading.then(() => true), outOfPatience]);
    clearTimeout(timer);
    if (!answered) {
      // Once per slow spell, not once per key.
      if (overdueReads === 0) {
        logger.warn('cache: read slow; asking the source without it', {
          kind: keyKind(key),
          waitedMs: waitMs,
        });
      }
      overdueReads += 1;
      void reading.finally(() => {
        overdueReads -= 1;
      });
    }
    return answered;
  }

  // Asks the source and starts storing its answer, without waiting for the write.
  async function fetchAndStore<T>(
    key: string,
    ttlMs: number,
    fetch: () => Promise<SourceResult<T>>,
  ): Promise<Fetched<T>> {
    const result = await fetch();
    if (!result.ok) return result;
    const fetchedAt = now();
    const stored = {
      data: result.data,
      fetchedAt,
      expiresAt: new Date(fetchedAt.getTime() + ttlMs),
    };
    unwritten.set(key, stored);
    writes.track(
      write(key, stored).finally(() => {
        if (unwritten.get(key) === stored) unwritten.delete(key);
      }),
    );
    return { ok: true, stored };
  }

  function fetchOnce<T>(key: string, ttlMs: number, fetch: () => Promise<SourceResult<T>>) {
    const pending = fetching.get(key);
    if (pending) return pending as Promise<Fetched<T>>;
    const promise = fetchAndStore(key, ttlMs, fetch).finally(() => fetching.delete(key));
    fetching.set(key, promise);
    return promise;
  }

  async function load<T>(
    key: string,
    ttlMs: number,
    schema: z.ZodType<T>,
    fetch: () => Promise<SourceResult<T>>,
    waitForCache: boolean,
  ): Promise<CachedResult<T>> {
    const recent = unwritten.get(key) as Stored<T> | undefined;
    if (recent && isFresh(recent)) return fromCache(recent);

    const reading = read(key, schema);
    if (waitForCache || (await answersInTime(reading, key))) {
      const stored = await reading;
      if (stored && isFresh(stored)) return fromCache(stored);
    }

    const fromSource = fetchOnce(key, ttlMs, fetch).then(
      async (fetched): Promise<CachedResult<T>> => {
        if (fetched.ok) {
          const { data, fetchedAt } = fetched.stored;
          return { status: 'ok', data, fetchedAt: fetchedAt.toISOString(), cached: false };
        }
        // Worth waiting for even when it's late: the only other answer is an error.
        const stored = await reading;
        if (!stored) return { status: 'error', error: fetched.error };
        if (isFresh(stored)) return fromCache(stored);
        const { data, fetchedAt } = stored;
        return {
          status: 'stale',
          data,
          fetchedAt: fetchedAt.toISOString(),
          error: fetched.error,
        };
      },
    );
    // A late read with a fresh result needn't wait for the source.
    const fromLateRead = reading.then((stored) =>
      stored && isFresh(stored) ? fromCache(stored) : fromSource,
    );
    return Promise.race([fromSource, fromLateRead]);
  }

  return {
    get(key, ttlMs, schema, fetch, { waitForCache = false } = {}) {
      const pending = inFlight.get(key);
      if (pending) return pending as Promise<CachedResult<z.infer<typeof schema>>>;
      const promise = load(key, ttlMs, schema, fetch, waitForCache).finally(() =>
        inFlight.delete(key),
      );
      inFlight.set(key, promise);
      return promise;
    },
  };
}
