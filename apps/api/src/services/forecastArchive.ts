import { ForecastPoint } from '@rowing/core';
import { and, asc, eq, gte, lt, lte, sql } from 'drizzle-orm';
import { z } from 'zod';
import { describeError, type Logger } from '../adapters/http.ts';
import { DATABASE_TIMEOUT_MS, type Database, withTimeout } from '../db/client.ts';
import type { PendingWrites } from '../db/pendingWrites.ts';
import { forecastArchive } from '../db/schema.ts';

export const FORECAST_RETENTION_DAYS = 400;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;

const Points = z.array(ForecastPoint);

export interface ArchivedForecast {
  ref: string;
  issuedAt: string;
  recordedAt: string;
  points: ForecastPoint[];
}

export interface ForecastArchive {
  // Keeps an NWPS forecast, once per gauge and issue time. Never throws: a failed write is
  // logged, and the request carries on without it. Callers needn't wait for it: until it has
  // been saved, unsaved() names its gauge.
  record(ref: string, issuedAt: string, points: readonly ForecastPoint[]): Promise<void>;
  // Gauges whose latest recorded forecast hasn't been saved: still being written, or failed.
  unsaved(): string[];
  // The forecasts for a gauge issued in [from, to], oldest first. For backtesting.
  issuedBetween(ref: string, from: string, to: string): Promise<ArchivedForecast[]>;
}

export interface ForecastArchiveOptions {
  db: Database;
  logger: Logger;
  writes: PendingWrites;
  now?: () => number; // milliseconds, for deciding when to prune
  timeoutMs?: number;
}

// NWPS flow forecasts as fetched, kept 400 days (#81, #170), so one season can be set beside the last. NWPS serves only its current forecast, so
// a forecast can only be compared with what was measured if it's kept when fetched. Old rows go
// as part of recording new ones, so removing them needs no job of its own.
export function createForecastArchive(options: ForecastArchiveOptions): ForecastArchive {
  const { db, logger, writes } = options;
  const now = options.now ?? Date.now;
  const timeoutMs = options.timeoutMs ?? DATABASE_TIMEOUT_MS;
  const unsaved = new Set<string>();
  let lastPrune = Number.NEGATIVE_INFINITY;

  async function save(
    ref: string,
    issuedAt: string,
    points: readonly ForecastPoint[],
  ): Promise<boolean> {
    try {
      await withTimeout(
        db
          .insert(forecastArchive)
          .values({ source: 'nwps', ref, issuedAt: new Date(issuedAt), points })
          .onConflictDoNothing(),
        timeoutMs,
      );
      return true;
    } catch (error) {
      logger.warn('forecast archive: write failed', { error: describeError(error) });
      return false;
    }
  }

  async function prune(): Promise<void> {
    try {
      await withTimeout(
        db
          .delete(forecastArchive)
          .where(
            lt(
              forecastArchive.issuedAt,
              sql`now() - (${FORECAST_RETENTION_DAYS}::int * interval '1 day')`,
            ),
          ),
        timeoutMs,
      );
    } catch (error) {
      logger.warn('forecast archive: pruning failed', { error: describeError(error) });
    }
  }

  return {
    async record(ref, issuedAt, points) {
      unsaved.add(ref);
      const saving = save(ref, issuedAt, points);
      writes.track(saving.then(() => {}));
      if (!(await saving)) return;
      unsaved.delete(ref);
      if (now() - lastPrune < PRUNE_INTERVAL_MS) return;
      lastPrune = now();
      const pruning = prune();
      writes.track(pruning);
      await pruning;
    },

    unsaved: () => [...unsaved],

    async issuedBetween(ref, from, to) {
      const rows = await withTimeout(
        db
          .select()
          .from(forecastArchive)
          .where(
            and(
              eq(forecastArchive.source, 'nwps'),
              eq(forecastArchive.ref, ref),
              gte(forecastArchive.issuedAt, new Date(from)),
              lte(forecastArchive.issuedAt, new Date(to)),
            ),
          )
          .orderBy(asc(forecastArchive.issuedAt)),
        timeoutMs,
      );
      return rows.map((row) => ({
        ref: row.ref,
        issuedAt: row.issuedAt.toISOString(),
        recordedAt: row.recordedAt.toISOString(),
        points: Points.parse(row.points),
      }));
    },
  };
}
