import {
  type Alert,
  ConditionsResponse,
  evaluateTimeline,
  type ForecastPoint,
  type Gauge,
  type Reading,
  toSI,
} from '@rowing/core';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTestDatabase, createUnresponsiveDatabase } from '../../test/database.ts';
import { fixture, routedFetch } from '../../test/fixtures.ts';
import type { SourceError, SourceResult } from '../adapters/http.ts';
import { createNwpsAdapter } from '../adapters/nwps/nwps.ts';
import type { FlowForecastSource, FlowSource, WeatherSource } from '../adapters/types.ts';
import { createUsgsAdapter } from '../adapters/usgs/usgs.ts';
import type { Database } from '../db/client.ts';
import { createPendingWrites, type PendingWrites } from '../db/pendingWrites.ts';
import { type ConditionsDeps, FORECAST_HOURS, getConditions } from './conditions.ts';
import { createForecastArchive } from './forecastArchive.ts';
import { createSourceCache } from './sourceCache.ts';
import { saveForecast } from './stageFlow.ts';

const LAT = 42.6;
const LON = -72.55;
const HOUR = 3_600_000;
const T0 = '2026-10-26T12:00:00.000Z';
const at = (h: number) => new Date(Date.parse(T0) + h * HOUR).toISOString();
const ok = <T>(data: T): SourceResult<T> => ({ ok: true, data });
const fail = (source: SourceError['source']): SourceResult<never> => ({
  ok: false,
  error: { source, kind: 'timeout', message: `${source} timed out` },
});

const montague: Gauge = {
  ref: 'usgs:USGS-01170500',
  source: 'usgs',
  name: 'CONNECTICUT RIVER AT MONTAGUE CITY, MA',
  lat: 42.58,
  lon: -72.57,
  metrics: ['flow', 'gaugeHeight'],
};
const mntm3: Gauge = {
  ref: 'nwps:MNTM3',
  source: 'nwps',
  name: 'Connecticut River at Montague',
  lat: 42.58,
  lon: -72.57,
  metrics: ['flow', 'gaugeHeight'],
  hasFlowForecast: true,
  linkedRef: 'usgs:USGS-01170500',
};
const usgsLatest: Reading[] = [
  {
    metric: 'flow',
    value: toSI(3600, 'cfs'), // 6% above the 3.4 kcfs forecast below, so it isn't set aside
    observedAt: '2026-10-26T11:45:00.000Z',
    fetchedAt: T0,
    source: 'usgs',
    sourceRef: 'USGS-01170500',
    qualifiers: ['provisional'],
  },
];
// Flow every 15 minutes from 08:45 to 11:30, rising toward the latest reading of 5,060 cfs.
// 33% from the 3.4 kcfs forecast for its hour, so the forecast is set aside.
const disagreeingReading: Reading = {
  ...(usgsLatest[0] as Reading),
  value: toSI(5060, 'cfs'),
  observedAt: '2026-10-26T12:10:00.000Z',
};
const flowHistory: Reading[] = Array.from({ length: 12 }, (_, i) => ({
  metric: 'flow',
  value: toSI(3100 + (500 * i) / 12, 'cfs'),
  observedAt: new Date(Date.parse('2026-10-26T08:45:00.000Z') + i * 15 * 60_000).toISOString(),
  fetchedAt: T0,
  source: 'usgs',
  sourceRef: 'USGS-01170500',
}));
const weather = (hours: number): ForecastPoint[] =>
  Array.from({ length: hours }, (_, h) => ({
    time: at(h),
    values: { windSpeed: 3, airTemp: 10 },
    provenance: {
      windSpeed: { kind: 'forecast', asOf: '2026-10-26T10:00:00.000Z', source: 'nws' },
      airTemp: { kind: 'forecast', asOf: '2026-10-26T10:00:00.000Z', source: 'nws' },
    },
  }));
// NWPS forecast for the first 30 hours.
const flowForecast: ForecastPoint[] = Array.from({ length: 30 }, (_, h) => ({
  time: at(h),
  values: { flow: toSI(3.4, 'kcfs') },
  provenance: {
    flow: {
      kind: 'forecast',
      asOf: '2026-10-26T06:00:00.000Z',
      source: 'nwps',
      sourceRef: 'MNTM3',
    },
  },
}));

function adapters() {
  const usgs: FlowSource = {
    id: 'usgs',
    findNearby: vi.fn(),
    getGauge: vi.fn(async () => ok(montague)),
    getLatest: vi.fn(async () => ok(usgsLatest)),
    getHistory: vi.fn(async (_id: string, metric: string) =>
      ok(metric === 'flow' ? flowHistory : []),
    ),
  };
  const nwps: FlowForecastSource = {
    id: 'nwps',
    findNearby: vi.fn(),
    getGauge: vi.fn(async () => ok(mntm3)),
    getStageFlow: vi.fn(async () =>
      ok({ observed: [], forecast: flowForecast, issuedAt: '2026-10-26T06:00:00.000Z' }),
    ),
  };
  const nws: WeatherSource = {
    id: 'nws',
    getPoint: vi.fn(async () =>
      ok({
        gridId: 'BOX',
        gridX: 20,
        gridY: 103,
        timeZone: 'America/New_York',
        place: 'Turners Falls, MA',
      }),
    ),
    getHourlyForecast: vi.fn(async (_lat, _lon, hours: number) => ok(weather(hours))),
    getCurrent: vi.fn(async () =>
      ok({
        basis: 'station' as const,
        station: { id: 'KORE', name: 'Orange Municipal Airport', distanceKm: 21.8 },
        readings: [
          {
            metric: 'windSpeed' as const,
            value: 2,
            observedAt: '2026-10-26T11:52:00.000Z',
            fetchedAt: T0,
            source: 'nws' as const,
            sourceRef: 'KORE',
          },
        ],
      }),
    ),
    getAlerts: vi.fn(async () => ok([])),
  };
  return { usgs, nwps, nws };
}

let close: () => Promise<void>;
let db: Database;
let pause: () => () => void;
let deps: ConditionsDeps;
let clock: Date;
let writes: PendingWrites;
beforeEach(async () => {
  const database = await createTestDatabase();
  writes = createPendingWrites({ graceMs: 60_000 });
  ({ close, db, pause } = database);
  clock = new Date('2026-10-26T12:20:00.000Z');
  deps = {
    ...adapters(),
    cache: createSourceCache({
      db: database.db,
      logger: { warn: vi.fn() },
      writes,
      now: () => clock,
    }),
    now: () => clock,
  };
});
afterEach(async () => {
  await writes.settle(); // PGlite hangs if it's closed during a query
  await close();
});

const conditions = (input: Partial<Parameters<typeof getConditions>[0]> = {}) =>
  getConditions({ lat: LAT, lon: LON, gaugeRef: 'usgs:USGS-01170500', ...input }, deps);

const failAll = () => {
  for (const fn of [deps.usgs.getGauge, deps.usgs.getLatest])
    vi.mocked(fn).mockResolvedValue(fail('usgs'));
  for (const fn of [deps.nwps.getGauge, deps.nwps.getStageFlow])
    vi.mocked(fn).mockResolvedValue(fail('nwps'));
  for (const fn of [
    deps.nws.getPoint,
    deps.nws.getHourlyForecast,
    deps.nws.getCurrent,
    deps.nws.getAlerts,
  ]) {
    vi.mocked(fn).mockResolvedValue(fail('nws'));
  }
};

describe('getConditions when every source answers', () => {
  it('returns a valid response with every source ok', async () => {
    const r = await conditions();
    expect(ConditionsResponse.safeParse(r).success).toBe(true);
    expect(r.sources).toEqual([
      { id: 'usgs', status: 'ok', fetchedAt: '2026-10-26T12:20:00.000Z' },
      { id: 'nwps', status: 'ok', fetchedAt: '2026-10-26T12:20:00.000Z' },
      { id: 'nws', status: 'ok', fetchedAt: '2026-10-26T12:20:00.000Z' },
    ]);
    expect(r.location).toEqual({
      lat: LAT,
      lon: LON,
      timezone: 'America/New_York',
      place: 'Turners Falls, MA',
    });
    expect(r.gauge).toEqual({ ref: montague.ref, name: montague.name, lat: 42.58, lon: -72.57 });
  });

  it('returns 48 hours from the current hour, merging weather and forecast flow', async () => {
    const r = await conditions();
    expect(r.forecast).toHaveLength(FORECAST_HOURS);
    expect(r.forecast[0]?.time).toBe(at(0));
    // Hour 0 takes the latest measurements (below); later hours are the forecasts.
    expect(r.forecast[1]?.values).toMatchObject({ windSpeed: 3, flow: toSI(3.4, 'kcfs') });
    expect(r.forecast[1]?.provenance.flow).toMatchObject({ kind: 'forecast', source: 'nwps' });
    // The NWPS forecast covers 30 hours; after it, flow is missing.
    expect(r.forecast[35]?.values.flow).toBeNull();
  });

  it('uses the latest observation for 3 hours when the gauge has no forecast (#117)', async () => {
    vi.mocked(deps.nwps.getGauge).mockResolvedValue(ok({ ...mntm3, hasFlowForecast: false }));
    const r = await conditions();
    expect(deps.nwps.getStageFlow).not.toHaveBeenCalled();
    // The 11:45 reading covers 12:00 to 14:00; 15:00 starts more than 3 hours after it.
    expect(r.forecast.slice(0, 3).every((p) => p.values.flow === toSI(3600, 'cfs'))).toBe(true);
    expect(r.forecast.slice(3).every((p) => p.values.flow === null)).toBe(true);
    expect(r.forecast[40]?.provenance.flow).toMatchObject({
      kind: 'observation',
      withheld: 'noForecast',
    });
  });

  it('combines current weather from the station with the gauge reading', async () => {
    const r = await conditions();
    expect(r.currentBasis).toBe('station');
    expect(r.station?.id).toBe('KORE');
    expect(r.current.map((x) => x.metric).sort()).toEqual(['flow', 'windSpeed']);
  });

  it('returns daylight for each local date in the window', async () => {
    const r = await conditions();
    expect(r.daylight.map((d) => d.date)).toEqual(['2026-10-26', '2026-10-27', '2026-10-28']);
  });

  it('uses local dates, not UTC: just after midnight UTC it is still the previous evening here', async () => {
    clock = new Date('2026-10-26T00:10:00.000Z'); // 20:10 on October 25 in Massachusetts
    const r = await conditions();
    expect(r.daylight.map((d) => d.date)).toEqual(['2026-10-25', '2026-10-26', '2026-10-27']);
  });

  it('works weather-only for a location without a gauge', async () => {
    const r = await conditions({ gaugeRef: undefined });
    expect(r.gauge).toBeUndefined();
    expect(r.sources.map((s) => s.id)).toEqual(['nws']);
    expect(r.forecast[0]?.values).not.toHaveProperty('flow');
  });

  it('builds each flow series from its own gauge, not the display gauge', async () => {
    vi.mocked(deps.nwps.getStageFlow).mockImplementation(async (lid) =>
      ok({
        observed: [],
        forecast: flowForecast.map((p) => ({
          ...p,
          values: { flow: lid === 'WDEM3' ? toSI(1.1, 'kcfs') : toSI(3.4, 'kcfs') },
        })),
        issuedAt: '2026-10-26T06:00:00.000Z',
      }),
    );
    const r = await conditions({ flowGaugeRefs: ['nwps:WDEM3'] });
    // Hour 1: hour 0 takes the latest measurements.
    expect(r.flowSeries[0]?.points[1]?.values.flow).toBe(toSI(1.1, 'kcfs'));
    expect(r.forecast[1]?.values.flow).toBe(toSI(3.4, 'kcfs'));
  });

  it('gives the display gauge the same flow when a rule set names it (#162)', async () => {
    const own = (await conditions()).gauge?.ref;
    if (!own) throw new Error('no display gauge');
    const r = await conditions({ flowGaugeRefs: [own] });
    expect(r.flowSeries[0]?.points.map((p) => p.values.flow)).toEqual(
      r.forecast.map((p) => p.values.flow),
    );
  });

  it('adds flow series for gauges rule sets name, which evaluation can use', async () => {
    const r = await conditions({ flowGaugeRefs: ['nwps:MNTM3'] });
    expect(r.flowSeries).toHaveLength(1);
    const series = r.flowSeries[0];
    expect(series?.gaugeRef).toBe('nwps:MNTM3');
    expect(series?.name).toBe('Connecticut River at Montague');
    expect(series?.points).toHaveLength(FORECAST_HOURS);
    expect(series?.points[0]?.values).toEqual({ flow: toSI(3.4, 'kcfs') });

    // The response plugs straight into core evaluation.
    const timeline = evaluateTimeline({
      forecast: r.forecast,
      flowByGauge: Object.fromEntries(r.flowSeries.map((s) => [s.gaugeRef, s.points])),
      ruleSet: {
        id: 'rs',
        name: 'Club A',
        boatClasses: [{ id: 'all', name: 'All' }],
        thresholds: [
          {
            id: 't',
            metric: 'flow',
            comparison: 'max',
            boundary: 'inclusive',
            value: toSI(20, 'kcfs'),
            enteredUnit: 'kcfs',
          },
        ],
        flowGaugeRef: 'nwps:MNTM3',
      },
      boatClassId: 'all',
      lat: LAT,
      lon: LON,
      now: clock.toISOString(),
    });
    expect(timeline.hours[0]?.status).toBe('within');
  });
});

describe('getConditions: the current hour uses the latest measurements (#75)', () => {
  it('replaces the forecast flow for the current hour with a newer gauge reading', async () => {
    const r = await conditions();
    expect(r.forecast[0]?.values.flow).toBe(toSI(3600, 'cfs'));
    expect(r.forecast[0]?.provenance.flow).toEqual({
      kind: 'observation',
      asOf: '2026-10-26T11:45:00.000Z',
      source: 'usgs',
      sourceRef: 'USGS-01170500',
      qualifiers: ['provisional'],
    });
  });

  it('keeps the forecast for every later hour, even with a reading from this hour', async () => {
    const agreeing = toSI(3600, 'cfs'); // 6% above the 3.4 kcfs forecast
    vi.mocked(deps.usgs.getLatest).mockResolvedValue(
      ok([
        { ...(usgsLatest[0] as Reading), value: agreeing, observedAt: '2026-10-26T12:10:00.000Z' },
      ]),
    );
    const r = await conditions();
    expect(r.forecast[0]?.values.flow).toBe(agreeing);
    expect(r.forecast.slice(1, 30).every((p) => p.values.flow === toSI(3.4, 'kcfs'))).toBe(true);
    expect(r.forecast.slice(1).every((p) => p.values.windSpeed === 3)).toBe(true);
  });

  it("sets aside a forecast more than 25% from this hour's reading (#82)", async () => {
    // 5,060 cfs measured at 12:10 against a 3.4 kcfs forecast for 12:00: 33% apart.
    vi.mocked(deps.usgs.getLatest).mockResolvedValue(ok([disagreeingReading]));
    const r = await conditions();
    // Only the current hour has flow: the measurement itself. The reading isn't held (#144).
    expect(r.forecast[0]?.values.flow).toBe(toSI(5060, 'cfs'));
    expect(r.forecast.slice(1).every((p) => p.values.flow === null)).toBe(true);
    expect(r.forecast[1]?.provenance.flow?.withheld).toBe('forecastDisagrees');
  });

  it("sets aside the forecast for a rule set's flow gauge the same way", async () => {
    vi.mocked(deps.usgs.getLatest).mockResolvedValue(ok([disagreeingReading]));
    const r = await conditions({ flowGaugeRefs: ['usgs:USGS-01170500'] });
    const points = r.flowSeries[0]?.points ?? [];
    expect(points[10]?.values.flow).toBeNull();
    expect(points[10]?.provenance.flow?.withheld).toBe('forecastDisagrees');
  });

  describe('evaluating a set-aside flow forecast (decision 0020)', () => {
    const evaluate = async (limitCfs: number) => {
      vi.mocked(deps.usgs.getLatest).mockResolvedValue(ok([disagreeingReading]));
      const r = await conditions();
      return evaluateTimeline({
        forecast: r.forecast,
        ruleSet: {
          id: 'rs',
          name: 'Club',
          boatClasses: [{ id: 'all', name: 'All' }],
          thresholds: [
            {
              id: 'flow',
              metric: 'flow',
              comparison: 'max',
              boundary: 'inclusive',
              value: toSI(limitCfs, 'cfs'),
              enteredUnit: 'cfs',
            },
          ],
        },
        boatClassId: 'all',
        lat: LAT,
        lon: LON,
        now: clock.toISOString(),
      }).hours;
    };

    it('gives probably within where the doubted forecast meets the limit, naming why', async () => {
      const hours = await evaluate(20000);
      expect(hours[0]?.status).toBe('within'); // the measurement itself
      expect(hours[1]?.status).toBe('probablyWithin');
      expect(hours[1]?.doubtful).toEqual([
        { thresholdId: 'flow', metric: 'flow', reason: 'forecastDisagrees' },
      ]);
      expect(hours[10]?.status).toBe('probablyWithin');
    });

    it('gives outside where the doubted forecast is past the limit, marked as doubtful', async () => {
      // The 3.4 kcfs forecast is over a 3,000 cfs limit.
      const hours = await evaluate(3000);
      expect(hours[1]?.status).toBe('outside');
      expect(hours[1]?.failures).toEqual([
        expect.objectContaining({ metric: 'flow', value: 3400, limit: 3000, doubtful: true }),
      ]);
    });

    it('is unknown past the end of the forecast, where nothing is left to doubt', async () => {
      const hours = await evaluate(20000);
      // The test forecast covers 30 hours.
      expect(hours[35]?.status).toBe('unknown');
      expect(hours[35]?.unknowns[0]?.reason).toBe('forecastDisagrees');
    });
  });

  // The numbers from #168: on December 23, 2026 Montague read about 20,800 cfs while the forecast
  // said about 15,600, just inside 25%, so it wasn't set aside. They are entered by hand here, since
  // the archived forecast isn't a fixture.
  it('gives probably within, not within, for the December 23 forecast close to the limit', async () => {
    vi.mocked(deps.usgs.getLatest).mockResolvedValue(
      ok([
        {
          ...(usgsLatest[0] as Reading),
          value: toSI(20_800, 'cfs'),
          observedAt: '2026-10-26T12:10:00.000Z',
        },
      ]),
    );
    vi.mocked(deps.nwps.getStageFlow).mockResolvedValue(
      ok({
        observed: [],
        forecast: flowForecast.map((p) => ({ ...p, values: { flow: toSI(15_650, 'cfs') } })),
        issuedAt: '2026-10-26T06:00:00.000Z',
      }),
    );
    const r = await conditions();
    expect(r.flowSetAside).toEqual([]);
    const { hours } = evaluateTimeline({
      forecast: r.forecast,
      ruleSet: {
        id: 'rs',
        name: 'Club',
        boatClasses: [{ id: 'all', name: 'All' }],
        thresholds: [
          {
            id: 'flow',
            metric: 'flow',
            comparison: 'max',
            boundary: 'inclusive',
            value: toSI(20_000, 'cfs'),
            enteredUnit: 'cfs',
          },
        ],
      },
      boatClassId: 'all',
      lat: LAT,
      lon: LON,
      now: clock.toISOString(),
    });
    expect(hours[0]?.status).toBe('outside'); // the measurement
    for (const hour of hours.slice(1, 10)) {
      expect(hour.status).toBe('probablyWithin');
      expect(hour.doubtful).toEqual([
        { thresholdId: 'flow', metric: 'flow', reason: 'closeToLimit' },
      ]);
    }
  });

  it('replaces forecast weather for the current hour with a newer station reading', async () => {
    const r = await conditions();
    expect(r.forecast[0]?.values.windSpeed).toBe(2);
    expect(r.forecast[0]?.provenance.windSpeed).toMatchObject({
      kind: 'observation',
      source: 'nws',
      sourceRef: 'KORE',
    });
    expect(r.forecast[0]?.values.airTemp).toBe(10); // the station reported none
  });

  it('keeps the forecast when the station reports no value, such as no gust', async () => {
    vi.mocked(deps.nws.getCurrent).mockResolvedValue(
      ok({
        basis: 'station' as const,
        station: { id: 'KORE', name: 'Orange Municipal Airport', distanceKm: 21.8 },
        readings: [
          {
            metric: 'windSpeed' as const,
            value: null,
            observedAt: '2026-10-26T11:52:00.000Z',
            fetchedAt: T0,
            source: 'nws' as const,
            sourceRef: 'KORE',
          },
        ],
      }),
    );
    const r = await conditions();
    expect(r.forecast[0]?.values.windSpeed).toBe(3);
    expect(r.forecast[0]?.provenance.windSpeed?.kind).toBe('forecast');
  });

  it('does not treat forecast-based current weather as a measurement', async () => {
    vi.mocked(deps.nws.getCurrent).mockResolvedValue(
      ok({
        basis: 'forecast' as const,
        readings: [
          {
            metric: 'windSpeed' as const,
            value: 9,
            observedAt: '2026-10-26T12:00:00.000Z',
            fetchedAt: T0,
            source: 'nws' as const,
          },
        ],
      }),
    );
    expect((await conditions()).forecast[0]?.values.windSpeed).toBe(3);
  });

  it('keeps a forecast issued after the reading', async () => {
    // A recent reading (11:45), but NWPS issued its forecast at 12:10.
    vi.mocked(deps.nwps.getStageFlow).mockResolvedValue(
      ok({
        observed: [],
        forecast: flowForecast.map((p) => ({
          ...p,
          provenance: {
            flow: {
              ...(p.provenance.flow as NonNullable<typeof p.provenance.flow>),
              asOf: '2026-10-26T12:10:00.000Z',
            },
          },
        })),
        issuedAt: '2026-10-26T12:10:00.000Z',
      }),
    );
    const r = await conditions();
    expect(r.forecast[0]?.values.flow).toBe(toSI(3.4, 'kcfs'));
  });

  it('ignores a reading from before the previous hour, which may no longer hold', async () => {
    clock = new Date('2026-10-26T14:20:00.000Z'); // the readings are from 11:45 and 11:52
    const r = await conditions();
    expect(r.forecast[0]?.time).toBe('2026-10-26T14:00:00.000Z');
    expect(r.forecast[0]?.values.windSpeed).toBe(3);
    expect(r.forecast[0]?.values.flow).toBe(toSI(3.4, 'kcfs'));
  });

  it('applies to the flow series of a gauge a rule set names, too', async () => {
    const r = await conditions({ flowGaugeRefs: ['usgs:USGS-01170500'] });
    expect(r.flowSeries[0]?.points[0]?.values.flow).toBe(toSI(3600, 'cfs'));
    expect(r.flowSeries[0]?.points[1]?.values.flow).toBe(toSI(3.4, 'kcfs'));
  });
});

describe('getConditions with failures', () => {
  it('returns what is available when one source fails, reporting it', async () => {
    vi.mocked(deps.nws.getHourlyForecast).mockResolvedValue(fail('nws'));
    const r = await conditions();
    expect(ConditionsResponse.safeParse(r).success).toBe(true);
    expect(r.sources.find((s) => s.id === 'nws')).toEqual({
      id: 'nws',
      status: 'error',
      fetchedAt: '2026-10-26T12:20:00.000Z',
      message: 'nws timed out',
    });
    expect(r.sources.find((s) => s.id === 'usgs')?.status).toBe('ok');
    expect(r.forecast).toHaveLength(FORECAST_HOURS);
    expect(r.forecast[0]?.values).not.toHaveProperty('windSpeed');
    expect(r.forecast[1]?.values.flow).toBe(toSI(3.4, 'kcfs'));
  });

  it('serves cached data marked stale when every source fails after it expires', async () => {
    await conditions();
    clock = new Date(clock.getTime() + 2 * HOUR); // past every short TTL
    failAll();
    const r = await conditions();
    expect(ConditionsResponse.safeParse(r).success).toBe(true);
    expect(r.sources.map((s) => s.status)).toEqual(['stale', 'stale', 'stale']);
    expect(r.sources[0]?.message).toBe('usgs timed out');
    expect(r.current.length).toBeGreaterThan(0);
    // The cached forecast was fetched 72 hours deep, so the window still starts at the current hour.
    expect(r.forecast[0]?.time).toBe('2026-10-26T14:00:00.000Z');
    expect(r.forecast[0]?.values.windSpeed).toBe(3);
    expect(r.forecast[47]?.values.windSpeed).toBe(3);
  });

  it('reports a source as error when one of its calls failed with nothing cached, even if others are stale', async () => {
    vi.mocked(deps.nws.getAlerts).mockResolvedValue(fail('nws'));
    await conditions(); // alerts fail and are not cached; the rest is
    clock = new Date(clock.getTime() + 2 * HOUR);
    failAll();
    const r = await conditions();
    expect(r.sources.find((s) => s.id === 'nws')?.status).toBe('error');
  });

  it("reports a source's oldest data as its fetch time", async () => {
    const first = clock.toISOString();
    await conditions();
    clock = new Date(clock.getTime() + 15 * 60_000); // current weather expired; the forecast has not
    const r = await conditions();
    expect(r.sources.find((s) => s.id === 'nws')?.fetchedAt).toBe(first);
  });

  describe('lookups do not age a source (#164)', () => {
    const source = (r: ConditionsResponse, id: string) => r.sources.find((s) => s.id === id);

    it('leaves the point lookup and gauge metadata out of the fetch time', async () => {
      await conditions();
      clock = new Date(clock.getTime() + 3 * 24 * HOUR); // the lookups are still cached
      vi.clearAllMocks();
      const r = await conditions();
      expect(deps.nws.getPoint).not.toHaveBeenCalled();
      expect(deps.usgs.getGauge).not.toHaveBeenCalled();
      expect(deps.nwps.getGauge).not.toHaveBeenCalled();
      const now = clock.toISOString();
      expect(r.sources).toEqual([
        { id: 'usgs', status: 'ok', fetchedAt: now },
        { id: 'nwps', status: 'ok', fetchedAt: now },
        { id: 'nws', status: 'ok', fetchedAt: now },
      ]);
    });

    it('gives the age of the data, not of a 20-day-old point lookup, when current weather fails', async () => {
      await conditions();
      clock = new Date(clock.getTime() + 20 * 24 * HOUR);
      const fetched = clock.toISOString();
      await conditions();
      clock = new Date(clock.getTime() + 11 * 60_000); // past the current weather TTL
      vi.mocked(deps.nws.getCurrent).mockResolvedValue(fail('nws'));
      expect(source(await conditions(), 'nws')).toEqual({
        id: 'nws',
        status: 'stale',
        fetchedAt: fetched,
        message: 'nws timed out',
      });
    });

    it('still counts a failed lookup toward the status', async () => {
      vi.mocked(deps.usgs.getGauge).mockResolvedValue(fail('usgs'));
      const r = await conditions();
      expect(source(r, 'usgs')).toEqual({
        id: 'usgs',
        status: 'error',
        fetchedAt: clock.toISOString(),
        message: 'usgs timed out',
      });
    });

    it('still counts a lookup served stale toward the status, without its age', async () => {
      await conditions();
      clock = new Date(clock.getTime() + 8 * 24 * HOUR); // past the metadata TTL
      vi.mocked(deps.usgs.getGauge).mockResolvedValue(fail('usgs'));
      expect(source(await conditions(), 'usgs')).toMatchObject({
        status: 'stale',
        fetchedAt: clock.toISOString(),
      });
    });

    it('gives no fetch time to a source that supplied only lookups', async () => {
      vi.mocked(deps.nwps.getGauge).mockResolvedValue(ok({ ...mntm3, hasFlowForecast: false }));
      const r = await conditions();
      expect(source(r, 'nwps')).toEqual({ id: 'nwps', status: 'ok' });
      expect(ConditionsResponse.safeParse(r).success).toBe(true);
    });
  });

  it('returns an empty but valid response when every source fails with nothing cached', async () => {
    failAll();
    const r = await conditions({ flowGaugeRefs: ['nwps:MNTM3'] });
    expect(ConditionsResponse.safeParse(r).success).toBe(true);
    expect(r.sources).toEqual([
      { id: 'usgs', status: 'error', message: 'usgs timed out' },
      { id: 'nwps', status: 'error', message: 'nwps timed out' },
      { id: 'nws', status: 'error', message: 'nws timed out' },
    ]);
    expect(r.current).toEqual([]);
    expect(r.location.timezone).toBeNull();
    expect(r.forecast).toHaveLength(FORECAST_HOURS);
    expect(r.forecast.every((p) => Object.keys(p.values).length === 0)).toBe(true);
    expect(r.flowSeries[0]?.points.every((p) => p.values.flow === undefined)).toBe(true);
  });

  describe('alerts have a status of their own (#161)', () => {
    const warning: Alert = {
      id: 'a1',
      event: 'Flood Warning',
      headline: null,
      severity: 'Severe',
      onset: '2026-10-27T19:34:00.000Z',
      ends: null,
    };

    it('returns the alerts received when another NWS call fails with nothing cached', async () => {
      vi.mocked(deps.nws.getAlerts).mockResolvedValue(ok([warning]));
      vi.mocked(deps.nws.getCurrent).mockResolvedValue(fail('nws'));
      const r = await conditions();
      expect(r.sources.find((s) => s.id === 'nws')?.status).toBe('error');
      expect(r.alerts).toEqual([warning]);
      expect(r.alertsStatus).toEqual({ status: 'ok', fetchedAt: '2026-10-26T12:20:00.000Z' });
    });

    it.each([
      ['a cached list', [warning]],
      ['a cached empty list', []],
    ])('marks %s stale, with its age, when the request fails', async (_name, cached) => {
      vi.mocked(deps.nws.getAlerts).mockResolvedValue(ok(cached));
      await conditions();
      clock = new Date(clock.getTime() + 6 * 60_000); // past the alerts TTL only
      vi.mocked(deps.nws.getAlerts).mockResolvedValue(fail('nws'));
      const r = await conditions();
      expect(r.alerts).toEqual(cached);
      expect(r.alertsStatus).toEqual({ status: 'stale', fetchedAt: '2026-10-26T12:20:00.000Z' });
    });

    it('is an error when the request fails with nothing cached', async () => {
      vi.mocked(deps.nws.getAlerts).mockResolvedValue(fail('nws'));
      const r = await conditions();
      expect(r.alerts).toEqual([]);
      expect(r.alertsStatus).toEqual({ status: 'error' });
    });
  });

  it('caches responses, so a second request within the TTL calls no adapter', async () => {
    await conditions();
    vi.clearAllMocks();
    await conditions();
    expect(deps.usgs.getLatest).not.toHaveBeenCalled();
    expect(deps.nws.getHourlyForecast).not.toHaveBeenCalled();
    expect(deps.nwps.getStageFlow).not.toHaveBeenCalled();
    expect(deps.usgs.getHistory).not.toHaveBeenCalled();
  });
});

describe('getConditions: a set-aside flow forecast, to show and never compare (#144)', () => {
  const disagreeing = () =>
    vi.mocked(deps.usgs.getLatest).mockResolvedValue(ok([disagreeingReading]));

  it('keeps the forecast it set aside, with the evidence', async () => {
    disagreeing();
    const r = await conditions();
    expect(r.flowSetAside).toEqual([
      {
        gaugeRef: 'usgs:USGS-01170500',
        issuedAt: '2026-10-26T06:00:00.000Z',
        measured: toSI(5060, 'cfs'),
        measuredAt: '2026-10-26T12:10:00.000Z',
        forecastForMeasurement: toSI(3.4, 'kcfs'),
        points: flowForecast.map((p) => ({ time: p.time, flow: toSI(3.4, 'kcfs') })),
      },
    ]);
    // Still never compared: those hours have no flow value.
    expect(r.forecast[10]?.values.flow).toBeNull();
    expect(ConditionsResponse.parse(r).flowSetAside).toHaveLength(1);
  });

  it('has none when the forecast agrees with the reading', async () => {
    vi.mocked(deps.usgs.getLatest).mockResolvedValue(
      ok([
        {
          ...(usgsLatest[0] as Reading),
          value: toSI(3600, 'cfs'),
          observedAt: '2026-10-26T12:10:00.000Z',
        },
      ]),
    );
    expect((await conditions()).flowSetAside).toEqual([]);
  });

  it("keeps one for a rule set's flow gauge too, once per gauge", async () => {
    disagreeing();
    const r = await conditions({ gaugeRef: undefined, flowGaugeRefs: ['usgs:USGS-01170500'] });
    expect(r.flowSetAside.map((f) => f.gaugeRef)).toEqual(['usgs:USGS-01170500']);
    const both = await conditions({ flowGaugeRefs: ['usgs:USGS-01170500'] });
    expect(both.flowSetAside).toHaveLength(1);
  });
});

// The recorded MNTM3 forecast, issued at 14:44 on October 25 with its first step at 18:00.
describe('getConditions: a flow forecast the gauge has not confirmed (#169)', () => {
  const GAUGE = 'usgs:USGS-01170500';
  const logger = { warn: vi.fn() };
  const recordedForecast = () => {
    deps.nwps = createNwpsAdapter({
      fetch: routedFetch([
        { path: '/gauges/01170500', respond: fixture('nwps/gauge-mntm3') },
        { path: '/gauges/MNTM3', respond: fixture('nwps/gauge-mntm3') },
        { path: '/gauges/MNTM3/stageflow', respond: fixture('nwps/stageflow-mntm3') },
      ]),
      logger,
      now: () => clock,
    });
  };
  const evaluate = (r: ConditionsResponse, limitCfs: number, flowGaugeRef?: string) =>
    evaluateTimeline({
      forecast: r.forecast,
      flowByGauge: Object.fromEntries(r.flowSeries.map((s) => [s.gaugeRef, s.points])),
      ruleSet: {
        id: 'rs',
        name: 'Club',
        boatClasses: [{ id: 'all', name: 'All' }],
        thresholds: [
          {
            id: 'flow',
            metric: 'flow',
            comparison: 'max',
            boundary: 'inclusive',
            value: toSI(limitCfs, 'cfs'),
            enteredUnit: 'cfs',
          },
        ],
        ...(flowGaugeRef ? { flowGaugeRef: flowGaugeRef as typeof GAUGE } : {}),
      },
      boatClassId: 'all',
      lat: LAT,
      lon: LON,
      now: clock.toISOString(),
    }).hours;
  const reasons = (hour: ReturnType<typeof evaluate>[number] | undefined) =>
    hour?.doubtful?.map((d) => d.reason);

  describe('just issued, so it starts after the latest reading', () => {
    beforeEach(() => {
      clock = new Date('2026-10-25T16:45:00.000Z');
      recordedForecast();
    });
    const measure = (cfs: number) =>
      vi.mocked(deps.usgs.getLatest).mockResolvedValue(
        ok([
          {
            ...(usgsLatest[0] as Reading),
            value: toSI(cfs, 'cfs'),
            observedAt: '2026-10-25T16:30:00.000Z',
          },
        ]),
      );

    it.each([
      ["the location's gauge", {}, undefined],
      ['a gauge a rule set names', { gaugeRef: undefined, flowGaugeRefs: [GAUGE] }, GAUGE],
    ] as const)('is set aside by its first step at %s', async (_, input, named) => {
      measure(7440);
      const r = await conditions(input as Parameters<typeof conditions>[0]);
      expect(ConditionsResponse.parse(r)).toEqual(r);
      expect(r.flowSetAside).toHaveLength(1);
      expect(r.flowSetAside[0]).toMatchObject({ gaugeRef: GAUGE, measured: toSI(7440, 'cfs') });
      const points = named ? r.flowSeries[0]?.points : r.forecast;
      expect(points?.[0]?.values.flow).toBe(toSI(7440, 'cfs'));
      const hours = evaluate(r, 20_000, named);
      expect(hours[0]?.status).toBe('within'); // the measurement
      // 17:00 is before the forecast starts, and the reading isn't held (#144).
      expect(hours[1]).toMatchObject({
        status: 'unknown',
        unknowns: [{ reason: 'forecastDisagrees' }],
      });
      expect(hours[2]?.status).toBe('probablyWithin');
      expect(reasons(hours[2])).toEqual(['forecastDisagrees']);
    });

    it('is used as before when its first step agrees, with the reading held until it starts', async () => {
      measure(3600); // the first step is 3,380 cfs
      const r = await conditions();
      expect(r.flowSetAside).toEqual([]);
      expect(
        evaluate(r, 20_000)
          .slice(0, 10)
          .map((h) => h.status),
      ).toEqual(Array.from({ length: 10 }, () => 'within'));
      expect(r.forecast[1]?.provenance.flow?.kind).toBe('observation');
      expect(r.forecast[2]?.provenance.flow?.kind).toBe('forecast');
    });
  });

  // The recorded ice-affected reading has no value. It stands in for Montague's own.
  describe('with an ice-affected latest reading', () => {
    beforeEach(() => {
      clock = new Date('2026-10-25T23:45:00.000Z');
      recordedForecast();
      const ice = createUsgsAdapter({
        fetch: routedFetch([
          { path: '/collections/latest-continuous/items', respond: fixture('usgs/latest-ice') },
        ]),
        logger,
        now: () => clock,
      });
      vi.mocked(deps.usgs.getLatest).mockImplementation((id) => ice.getLatest(id));
    });

    it.each([
      ["the location's gauge", {}, undefined],
      ['a gauge a rule set names', { gaugeRef: undefined, flowGaugeRefs: [GAUGE] }, GAUGE],
    ] as const)('makes forecast hours probably within at %s', async (_, input, named) => {
      const r = await conditions(input as Parameters<typeof conditions>[0]);
      expect(ConditionsResponse.parse(r)).toEqual(r);
      expect(r.flowSetAside).toEqual([]);
      const hours = evaluate(r, 20_000, named).slice(0, 48);
      for (const hour of hours) {
        expect(hour.status).toBe('probablyWithin');
        expect(reasons(hour)).toEqual(['forecastUnconfirmed']);
      }
      expect(evaluate(r, 3000, named)[1]?.status).toBe('outside');
      // 3.38 kcfs at 00:00 is above 75% of 4,000 cfs.
      expect(reasons(evaluate(r, 4000, named)[1])).toEqual(['forecastUnconfirmed', 'closeToLimit']);
    });

    it('leaves gauge height forecasts alone', async () => {
      const r = await conditions();
      expect(r.forecast[5]?.provenance.gaugeHeight?.kind).toBe('forecast');
      expect(r.forecast[5]?.provenance.gaugeHeight?.unconfirmed).toBeUndefined();
    });
  });

  it('keeps a flagged reading with a value as the current hour, which is unknown', async () => {
    vi.mocked(deps.usgs.getLatest).mockResolvedValue(
      ok([{ ...(usgsLatest[0] as Reading), qualifiers: ['provisional', 'estimated'] }]),
    );
    const hours = evaluate(await conditions(), 20_000);
    expect(hours[0]).toMatchObject({ status: 'unknown', unknowns: [{ reason: 'qualified' }] });
    expect(reasons(hours[1])).toEqual(['forecastUnconfirmed']);
  });
});

describe('getConditions: forecast archive (#81)', () => {
  it('keeps each NWPS forecast it fetches, but not one served from the cache', async () => {
    const record = vi.fn(async () => {});
    deps = { ...deps, archive: { record, unsaved: () => [], issuedBetween: vi.fn() } };
    await conditions();
    expect(record).toHaveBeenCalledWith('MNTM3', '2026-10-26T06:00:00.000Z', flowForecast);
    record.mockClear();
    await conditions();
    expect(record).not.toHaveBeenCalled();
  });

  it('keeps nothing when NWPS has no forecast', async () => {
    const record = vi.fn(async () => {});
    deps = { ...deps, archive: { record, unsaved: () => [], issuedBetween: vi.fn() } };
    vi.mocked(deps.nwps.getStageFlow).mockResolvedValue(
      ok({ observed: [], forecast: [], issuedAt: null }),
    );
    await conditions();
    expect(record).not.toHaveBeenCalled();
  });
});

describe('getConditions with a slow database (#166)', () => {
  it('asks each source once and archives the forecast when the database answers late', async () => {
    const resume = pause();
    const slow = createPendingWrites({ graceMs: 5 });
    const warn = vi.fn();
    const archive = createForecastArchive({ db, logger: { warn }, writes: slow });
    const cache = createSourceCache({
      db,
      logger: { warn },
      writes: slow,
      now: () => clock,
      patienceMs: 5,
    });
    deps = { ...deps, cache, archive };
    // The rule set names the forecast point the display gauge leads to, so both need MNTM3's
    // forecast, at different moments.
    const r = await conditions({ flowGaugeRefs: ['nwps:MNTM3'] });
    expect(r.sources.map((s) => s.status)).toEqual(['ok', 'ok', 'ok']);
    for (const call of [
      deps.usgs.getGauge,
      deps.usgs.getLatest,
      deps.nwps.getStageFlow,
      deps.nws.getPoint,
      deps.nws.getHourlyForecast,
      deps.nws.getCurrent,
      deps.nws.getAlerts,
    ])
      expect(call).toHaveBeenCalledTimes(1);

    // The response needn't wait for the save. The client's follow-up finishes it, from memory.
    expect(archive.unsaved()).toEqual(['MNTM3']);
    const saving = saveForecast({ nwps: deps.nwps, cache, archive }, 'MNTM3');
    resume();
    await saving;
    expect(archive.unsaved()).toEqual([]);
    expect(deps.nwps.getStageFlow).toHaveBeenCalledTimes(1);
    const kept = await archive.issuedBetween('MNTM3', '2026-10-26T00:00:00Z', T0);
    expect(kept.map((f) => f.issuedAt)).toEqual(['2026-10-26T06:00:00.000Z']);
  });

  it('answers from the sources alone when the database never answers', async () => {
    const unresponsive = await createUnresponsiveDatabase();
    const slow = createPendingWrites({ graceMs: 5 });
    const options = { db: unresponsive.db, logger: { warn: vi.fn() }, writes: slow, timeoutMs: 50 };
    try {
      deps = {
        ...deps,
        cache: createSourceCache({ ...options, patienceMs: 5 }),
        archive: createForecastArchive(options),
      };
      const r = await conditions();
      await slow.settle();
      expect(r.sources.map((s) => s.status)).toEqual(['ok', 'ok', 'ok']);
      expect(r.forecast[1]?.values).toMatchObject({ windSpeed: 3, flow: toSI(3.4, 'kcfs') });
    } finally {
      await unresponsive.close();
    }
  });
});

describe('saveForecast (#166)', () => {
  it('saves the forecast from an instance that never saw it, by asking NWPS', async () => {
    const archive = createForecastArchive({ db, logger: { warn: vi.fn() }, writes });
    await saveForecast({ nwps: deps.nwps, cache: deps.cache, archive }, 'MNTM3');
    await writes.settle();
    // A repeat finds it in the cache, and keeps it once.
    await saveForecast({ nwps: deps.nwps, cache: deps.cache, archive }, 'MNTM3');
    expect(deps.nwps.getStageFlow).toHaveBeenCalledTimes(1);
    expect(await archive.issuedBetween('MNTM3', '2026-10-26T00:00:00Z', T0)).toHaveLength(1);
  });

  it('keeps nothing when NWPS fails and nothing is stored', async () => {
    const record = vi.fn(async () => {});
    vi.mocked(deps.nwps.getStageFlow).mockResolvedValue(fail('nwps'));
    const archive = { record, unsaved: () => [], issuedBetween: vi.fn() };
    await saveForecast({ nwps: deps.nwps, cache: deps.cache, archive }, 'MNTM3');
    expect(record).not.toHaveBeenCalled();
  });
});

describe('getConditions: fog (#42)', () => {
  it('carries the NWS fog call through to each hour, keeping unknown hours without one', async () => {
    vi.mocked(deps.nws.getHourlyForecast).mockImplementation(async (_lat, _lon, hours: number) =>
      ok(
        weather(hours).map((p, i) =>
          i === 1 ? { ...p, fog: 'patchy' } : i < 3 ? { ...p, fog: null } : p,
        ),
      ),
    );
    const r = await conditions();
    expect(r.forecast[1]?.fog).toBe('patchy');
    expect(r.forecast[2]?.fog).toBeNull();
    expect(r.forecast[5]).not.toHaveProperty('fog');
    expect(ConditionsResponse.parse(r).forecast[1]?.fog).toBe('patchy');
  });

  it('carries the kinds of fog through, and from the cache (#164)', async () => {
    const fogEntries: ForecastPoint['fogEntries'] = [{ kind: 'freezing_fog', coverage: 'patchy' }];
    vi.mocked(deps.nws.getHourlyForecast).mockImplementation(async (_lat, _lon, hours: number) =>
      ok(weather(hours).map((p, i) => (i === 1 ? { ...p, fog: 'patchy', fogEntries } : p))),
    );
    for (const r of [await conditions(), await conditions()]) {
      expect(ConditionsResponse.parse(r).forecast[1]?.fogEntries).toEqual(fogEntries);
      expect(r.forecast[2]).not.toHaveProperty('fogEntries');
    }
    expect(deps.nws.getHourlyForecast).toHaveBeenCalledTimes(1);
  });
});

describe('getConditions: flow and gauge height trends (#73)', () => {
  const latestHeight: Reading = {
    metric: 'gaugeHeight',
    value: 3.2,
    observedAt: '2026-10-26T11:45:00.000Z',
    fetchedAt: T0,
    source: 'usgs',
    sourceRef: 'USGS-01170500',
  };

  it("measures the display gauge's trend from its last 3 hours of readings", async () => {
    const r = await conditions();
    expect(r.trends).toEqual([
      {
        metric: 'flow',
        direction: 'rising',
        ratePerHour: expect.closeTo(toSI(500, 'cfs') / 3, 9),
        from: '2026-10-26T08:45:00.000Z',
        to: '2026-10-26T11:45:00.000Z',
      },
    ]);
    expect(ConditionsResponse.parse(r).trends).toHaveLength(1);
  });

  it('asks for the 4 hours before now, for flow and gauge height', async () => {
    await conditions();
    const from = '2026-10-26T08:20:00.000Z';
    const to = '2026-10-26T12:20:00.000Z';
    expect(deps.usgs.getHistory).toHaveBeenCalledWith('USGS-01170500', 'flow', from, to);
    expect(deps.usgs.getHistory).toHaveBeenCalledWith('USGS-01170500', 'gaugeHeight', from, to);
  });

  it('has a trend only for metrics the gauge reports now', async () => {
    vi.mocked(deps.usgs.getLatest).mockResolvedValue(ok([...usgsLatest, latestHeight]));
    const r = await conditions();
    expect(r.trends.map((t) => [t.metric, t.direction])).toEqual([
      ['flow', 'rising'],
      ['gaugeHeight', 'unknown'],
    ]);
    expect(r.trends[1]).toMatchObject({ reason: 'shortHistory' });
  });

  it("is unknown, not stable, when a metric's history fails, without failing the source", async () => {
    vi.mocked(deps.usgs.getLatest).mockResolvedValue(ok([...usgsLatest, latestHeight]));
    vi.mocked(deps.usgs.getHistory).mockImplementation(async (_id, metric) =>
      metric === 'flow' ? fail('usgs') : ok([]),
    );
    const r = await conditions();
    expect(r.trends).toEqual([
      { metric: 'flow', direction: 'unknown', reason: 'historyError' },
      { metric: 'gaugeHeight', direction: 'unknown', reason: 'shortHistory' },
    ]);
    expect(r.sources.find((s) => s.id === 'usgs')?.status).toBe('ok');
  });

  it('has no trends without a gauge reading', async () => {
    vi.mocked(deps.usgs.getLatest).mockResolvedValue(fail('usgs'));
    expect((await conditions()).trends).toEqual([]);
    expect((await conditions({ gaugeRef: undefined })).trends).toEqual([]);
  });

  it('fetches no history for the flow series of a gauge a rule set names', async () => {
    await conditions({ gaugeRef: undefined, flowGaugeRefs: ['usgs:USGS-01170500'] });
    expect(deps.usgs.getHistory).not.toHaveBeenCalled();
  });

  it("uses an NWPS gauge's own observations as its history", async () => {
    const observed: Reading[] = [0, 3].map((h) => ({
      metric: 'flow',
      value: h === 0 ? 100 : 70,
      observedAt: new Date(Date.parse('2026-10-26T09:00:00.000Z') + h * HOUR).toISOString(),
      fetchedAt: T0,
      source: 'nwps',
      sourceRef: 'MNTM3',
    }));
    vi.mocked(deps.nwps.getStageFlow).mockResolvedValue(
      ok({ observed, forecast: flowForecast, issuedAt: '2026-10-26T06:00:00.000Z' }),
    );
    const r = await conditions({ gaugeRef: 'nwps:MNTM3' });
    expect(r.trends).toMatchObject([{ metric: 'flow', direction: 'falling', ratePerHour: -10 }]);
    expect(deps.usgs.getHistory).not.toHaveBeenCalled();
  });
});
