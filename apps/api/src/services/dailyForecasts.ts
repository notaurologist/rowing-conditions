import { Gauge } from '@rowing/core';
import { and, count, desc, gte, like, sql } from 'drizzle-orm';
import { describeError, type Logger } from '../adapters/http.ts';
import { DATABASE_TIMEOUT_MS, type Database, withTimeout } from '../db/client.ts';
import { forecastArchive, sourceCache } from '../db/schema.ts';

export const IN_USE_DAYS = 90;
export const MAX_DAILY_GAUGES = 25;
const AT_ONCE = 5;
const LIST_ATTEMPTS = 3;

export interface DailyForecastDeps {
  db: Database;
  logger: Logger;
  save: (lid: string) => Promise<boolean>; // false when the forecast couldn't be fetched
  unsaved: () => string[]; // gauges whose fetched forecast didn't reach the database
  timeoutMs?: number;
}

// NWPS gauges with a flow forecast that someone looked at in the last 90 days. The lookup stored
// for each gauge names only the gauge, so this needs no record of who looked or where they row.
// The job itself never renews a lookup, so a gauge nobody views drops out. Anyone can view any
// gauge, so the number is limited, and those with the most saved forecasts come first.
export async function gaugesInUse(db: Database): Promise<string[]> {
  const [lookups, saved] = await Promise.all([
    db
      .select({ payload: sourceCache.payload })
      .from(sourceCache)
      .where(
        and(
          like(sourceCache.key, 'nwps:gauge:%'),
          gte(sourceCache.fetchedAt, sql`now() - (${IN_USE_DAYS}::int * interval '1 day')`),
        ),
      )
      .orderBy(desc(sourceCache.fetchedAt)),
    db
      .select({ ref: forecastArchive.ref, forecasts: count() })
      .from(forecastArchive)
      .groupBy(forecastArchive.ref),
  ]);
  const forecasts = new Map(saved.map((s) => [s.ref, s.forecasts]));
  const lids = lookups.flatMap(({ payload }) => {
    const gauge = Gauge.safeParse(payload); // null where NWPS has no such gauge
    return gauge.success && gauge.data.source === 'nwps' && gauge.data.hasFlowForecast
      ? [gauge.data.ref.slice('nwps:'.length)]
      : [];
  });
  return [...new Set(lids)]
    .sort((a, b) => (forecasts.get(b) ?? 0) - (forecasts.get(a) ?? 0))
    .slice(0, MAX_DAILY_GAUGES);
}

// Fetches and keeps the current forecast of every gauge in use (#170). Safe to run twice: a
// forecast already kept is left as it is.
export async function saveDailyForecasts(
  deps: DailyForecastDeps,
): Promise<{ gauges: number; missed: string[] }> {
  const lids = await listGauges(deps);
  const missed = new Set<string>();
  for (let i = 0; i < lids.length; i += AT_ONCE) {
    await Promise.all(
      lids.slice(i, i + AT_ONCE).map(async (lid) => {
        if (!(await deps.save(lid))) missed.add(lid);
      }),
    );
  }
  for (const lid of deps.unsaved()) missed.add(lid);
  if (missed.size > 0)
    deps.logger.warn('daily forecasts: some not saved', { gauges: [...missed].join(',') });
  return { gauges: lids.length, missed: [...missed] };
}

// The job is often the first thing to use the database in a day, and waking it can take longer
// than one time limit (#166). Vercel doesn't run a failed job again.
async function listGauges({ db, logger, timeoutMs = DATABASE_TIMEOUT_MS }: DailyForecastDeps) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await withTimeout(gaugesInUse(db), timeoutMs);
    } catch (error) {
      if (attempt < LIST_ATTEMPTS) continue;
      logger.warn('daily forecasts: could not list gauges', { error: describeError(error) });
      throw error;
    }
  }
}
