import type { ForecastPoint, Gauge } from '@rowing/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase } from '../../test/database.ts';
import type { Logger } from '../adapters/http.ts';
import type { StageFlow } from '../adapters/types.ts';
import { createPendingWrites } from '../db/pendingWrites.ts';
import {
  gaugesInUse,
  IN_USE_DAYS,
  MAX_DAILY_GAUGES,
  saveDailyForecasts,
} from './dailyForecasts.ts';
import { createForecastArchive } from './forecastArchive.ts';
import { createSourceCache } from './sourceCache.ts';
import { saveForecast } from './stageFlow.ts';

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
  close = undefined;
});

async function setup() {
  const testDb = await createTestDatabase();
  close = testDb.close;
  const { client, db } = testDb;
  // What the app stores when someone views a gauge.
  const viewed = (id: string, daysAgo: number, gauge: Partial<Gauge> | null = {}) => {
    const payload = gauge && {
      ref: `nwps:${id}`,
      source: 'nwps',
      name: id,
      lat: 42.6,
      lon: -72.6,
      metrics: ['flow'],
      hasFlowForecast: true,
      ...gauge,
    };
    return client.query(
      `insert into source_cache (key, payload, fetched_at, expires_at)
       values ($1, $2, now() - $3 * interval '1 day', now() - $3 * interval '1 day' + interval '7 days')`,
      [`nwps:gauge:${id}`, JSON.stringify(payload), daysAgo],
    );
  };
  const archived = (ref: string, daysAgo: number) =>
    client.query(
      `insert into forecast_archive (source, ref, issued_at, points)
       values ('nwps', $1, now() - $2 * interval '1 day', '[]')`,
      [ref, daysAgo],
    );
  return { ...testDb, db, viewed, archived };
}

describe('gaugesInUse (#170)', () => {
  it('lists gauges with a forecast that were viewed lately, even after their lookup expired', async () => {
    const { db, viewed } = await setup();
    await viewed('MNTM3', IN_USE_DAYS - 1);
    await viewed('OLDM3', IN_USE_DAYS + 1);
    await viewed('NOFM3', 1, { hasFlowForecast: false });
    await viewed('00000000', 1, null); // NWPS has no such gauge
    expect(await gaugesInUse(db)).toEqual(['MNTM3']);
  });

  it('lists a gauge once when it was looked up by both of its ids', async () => {
    const { db, viewed } = await setup();
    await viewed('MNTM3', 1);
    await viewed('01170500', 2, { ref: 'nwps:MNTM3' });
    expect(await gaugesInUse(db)).toEqual(['MNTM3']);
  });

  it('is limited, and keeps the gauges with the most saved forecasts', async () => {
    const { db, viewed, archived } = await setup();
    await viewed('MNTM3', 30);
    for (const day of [31, 32]) await archived('MNTM3', day);
    for (let i = 0; i < MAX_DAILY_GAUGES + 5; i++) await viewed(`X${i}`, 0);
    const gauges = await gaugesInUse(db);
    expect(gauges).toHaveLength(MAX_DAILY_GAUGES);
    expect(gauges[0]).toBe('MNTM3');
  });
});

describe('saveDailyForecasts (#170)', () => {
  const issuedAt = '2026-12-24T15:58:00.000Z';
  const forecast: ForecastPoint[] = [
    {
      time: '2026-12-24T18:00:00.000Z',
      values: { flow: 95 },
      provenance: {
        flow: { kind: 'forecast', asOf: issuedAt, source: 'nwps', sourceRef: 'MNTM3' },
      },
    },
  ];

  async function job(failing: string[] = []) {
    const base = await setup();
    const warn = vi.fn<Logger['warn']>();
    const logger = { warn };
    const writes = createPendingWrites();
    const cache = createSourceCache({ db: base.db, logger, writes });
    const archive = createForecastArchive({ db: base.db, logger, writes });
    const getStageFlow = vi.fn(async (lid: string) =>
      failing.includes(lid)
        ? {
            ok: false as const,
            error: { source: 'nwps' as const, kind: 'timeout' as const, message: 'timed out' },
          }
        : { ok: true as const, data: { observed: [], forecast, issuedAt } as StageFlow },
    );
    const run = () =>
      saveDailyForecasts({
        db: base.db,
        logger,
        save: (lid) => saveForecast({ nwps: { getStageFlow }, cache, archive }, lid),
        unsaved: archive.unsaved,
      });
    const kept = async () =>
      (
        await base.client.query<{ ref: string }>('select ref from forecast_archive order by ref')
      ).rows.map((r) => r.ref);
    return { ...base, warn, getStageFlow, run, kept };
  }

  it('fetches and keeps the forecast of every gauge in use, and running again changes nothing', async () => {
    const { viewed, run, kept, warn } = await job();
    for (const id of ['A', 'B', 'C', 'D', 'E', 'F', 'G']) await viewed(id, 1);
    expect(await run()).toEqual({ gauges: 7, missed: [] });
    expect(await run()).toEqual({ gauges: 7, missed: [] });
    expect(await kept()).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    expect(warn).not.toHaveBeenCalled();
  });

  it('does nothing when no gauge is in use, and does not keep a gauge in use by itself', async () => {
    const { viewed, archived, run, getStageFlow } = await job();
    await viewed('MNTM3', IN_USE_DAYS + 1);
    await archived('MNTM3', 1);
    expect(await run()).toEqual({ gauges: 0, missed: [] });
    expect(getStageFlow).not.toHaveBeenCalled();
  });

  it('saves the others when one gauge fails, and names it', async () => {
    const { viewed, run, kept, warn } = await job(['B']);
    for (const id of ['A', 'B', 'C']) await viewed(id, 1);
    expect(await run()).toEqual({ gauges: 3, missed: ['B'] });
    expect(await kept()).toEqual(['A', 'C']);
    expect(warn).toHaveBeenCalledWith('daily forecasts: some not saved', { gauges: 'B' });
  });

  it('waits for a database that is slow to wake', async () => {
    const { db, viewed, pause } = await setup();
    await viewed('MNTM3', 1);
    const resume = pause();
    const save = vi.fn(async () => true);
    const running = saveDailyForecasts({
      db,
      logger: { warn: vi.fn() },
      save,
      unsaved: () => [],
      timeoutMs: 100,
    });
    setTimeout(resume, 150); // past the first time limit
    expect(await running).toEqual({ gauges: 1, missed: [] });
    expect(save).toHaveBeenCalledWith('MNTM3');
  });
});
