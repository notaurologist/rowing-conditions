import {
  Alert,
  type ConditionsResponse,
  daylightTimes,
  type FlowSetAside,
  ForecastPoint,
  Gauge,
  type GaugeRef,
  Reading,
  type SourceId,
  type SourceStatus,
  type Trend,
  TrendMetric,
  trendOf,
  UtcTime,
} from '@rowing/core';
import { z } from 'zod';
import type { FlowForecastSource, FlowSource, WeatherSource } from '../adapters/types.ts';
import type { ForecastArchive } from './forecastArchive.ts';
import { withLatestMeasurements } from './latestMeasurements.ts';
import { flowDisagreement, riverHours } from './riverHours.ts';
import { type CachedResult, cacheTtlMs, type SourceCache } from './sourceCache.ts';

export const FORECAST_HOURS = 48;
// Cached longer than shown, so a cached forecast still covers the next 48 hours as time passes.
const FORECAST_HOURS_FETCHED = 72;
const HOUR = 3_600_000;
// Recent readings fetched for trends: the 3-hour window, plus an hour for the latest reading
// to lag the current time.
const TREND_HISTORY_HOURS = 4;

// Schemas for cached payloads: stored JSON is re-validated on read.
const Readings = z.array(Reading);
const ForecastPoints = z.array(ForecastPoint);
const StageFlowPayload = z.object({
  observed: Readings,
  forecast: ForecastPoints,
  issuedAt: UtcTime.nullable(),
});
const WeatherPointPayload = z.object({
  gridId: z.string(),
  gridX: z.number(),
  gridY: z.number(),
  timeZone: z.string(),
  place: z.string().optional(),
});
const CurrentWeatherPayload = z.object({
  basis: z.enum(['station', 'forecast']),
  station: z.object({ id: z.string(), name: z.string(), distanceKm: z.number() }).optional(),
  readings: Readings,
});

export interface ConditionsDeps {
  usgs: FlowSource;
  nwps: FlowForecastSource;
  nws: WeatherSource;
  cache: SourceCache;
  now: () => Date;
  archive?: ForecastArchive; // keeps each NWPS forecast fetched (#81)
}

export interface ConditionsInput {
  lat: number;
  lon: number;
  gaugeRef?: GaugeRef; // the location's display gauge
  flowGaugeRefs?: GaugeRef[]; // gauges named by rule sets for their flow limits
}

// One source call. A lookup finds where to ask (a gauge's metadata, the NWS grid) and is cached
// for days: its failure counts toward the source's status, but its age isn't the data's (#164).
interface SourceCall {
  source: SourceId;
  result: CachedResult<unknown>;
  lookup: boolean;
}

interface River {
  gauge: Gauge | null;
  latest: Reading[];
  forecast: ForecastPoint[];
  // Recent readings for trends, by metric; null if they couldn't be loaded. Only for the display
  // gauge. Absent for an NWPS gauge, whose latest readings reach back days.
  history?: Record<TrendMetric, Reading[] | null>;
}

function splitRef(ref: GaugeRef): { source: 'usgs' | 'nwps'; id: string } {
  const at = ref.indexOf(':');
  return { source: ref.slice(0, at) as 'usgs' | 'nwps', id: ref.slice(at + 1) };
}

// Local solar dates covering the window, so daylight needs no time zone.
function solarDates(times: readonly string[], lon: number): string[] {
  const dates = times.map((t) =>
    new Date(Date.parse(t) + (lon / 15) * HOUR).toISOString().slice(0, 10),
  );
  return [...new Set(dates)].sort();
}

export async function getConditions(
  input: ConditionsInput,
  deps: ConditionsDeps,
): Promise<ConditionsResponse> {
  const { lat, lon } = input;
  const { cache, usgs, nwps, nws } = deps;
  const point = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const calls: SourceCall[] = [];
  const record = async <T>(
    source: SourceId,
    pending: Promise<CachedResult<T>>,
    lookup: boolean,
  ) => {
    const result = await pending;
    calls.push({ source, result, lookup });
    return result.status === 'error' ? undefined : result.data;
  };
  const track = <T>(source: SourceId, pending: Promise<CachedResult<T>>) =>
    record(source, pending, false);
  const trackLookup = <T>(source: SourceId, pending: Promise<CachedResult<T>>) =>
    record(source, pending, true);

  // Recent readings of one metric. A failure leaves only the trend unknown, so it isn't
  // reported as the source failing.
  async function usgsHistory(id: string, metric: TrendMetric): Promise<Reading[] | null> {
    const to = deps.now();
    const from = new Date(to.getTime() - TREND_HISTORY_HOURS * HOUR);
    const result = await cache.get(
      `usgs:history:${id}:${metric}`,
      cacheTtlMs.usgsHistory,
      Readings,
      () => usgs.getHistory(id, metric, from.toISOString(), to.toISOString()),
    );
    return result.status === 'error' ? null : result.data;
  }

  async function river(ref: GaugeRef, withHistory = false): Promise<River> {
    const { source, id } = splitRef(ref);
    const stageFlow = (lid: string) =>
      track(
        'nwps',
        cache.get(`nwps:stageflow:${lid}`, cacheTtlMs.nwpsStageFlow, StageFlowPayload, async () => {
          const result = await nwps.getStageFlow(lid);
          // Each new forecast is kept, so it can later be compared with what was measured (#81).
          if (result.ok && result.data.issuedAt && result.data.forecast.length > 0)
            await deps.archive?.record(lid, result.data.issuedAt, result.data.forecast);
          return result;
        }),
      );
    const nwpsGauge = (identifier: string) =>
      trackLookup(
        'nwps',
        cache.get(`nwps:gauge:${identifier}`, cacheTtlMs.gaugeMetadata, Gauge.nullable(), () =>
          nwps.getGauge(identifier),
        ),
      );

    if (source === 'nwps') {
      const [gauge, flow] = await Promise.all([nwpsGauge(id), stageFlow(id)]);
      // NWPS observations already reach back days, so they double as history.
      return { gauge: gauge ?? null, latest: flow?.observed ?? [], forecast: flow?.forecast ?? [] };
    }

    const usgsNumber = id.replace(/^USGS-/, '');
    const [gauge, latest, forecastPoint, ...histories] = await Promise.all([
      trackLookup(
        'usgs',
        cache.get(`usgs:gauge:${id}`, cacheTtlMs.gaugeMetadata, Gauge.nullable(), () =>
          usgs.getGauge(id),
        ),
      ),
      track(
        'usgs',
        cache.get(`usgs:latest:${id}`, cacheTtlMs.usgsLatest, Readings, () => usgs.getLatest(id)),
      ),
      nwpsGauge(usgsNumber),
      ...(withHistory ? [usgsHistory(id, 'flow'), usgsHistory(id, 'gaugeHeight')] : []),
    ]);
    const lid = forecastPoint?.hasFlowForecast ? splitRef(forecastPoint.ref).id : undefined;
    const flow = lid ? await stageFlow(lid) : undefined;
    const [flowHistory = null, heightHistory = null] = histories;
    const history = withHistory ? { flow: flowHistory, gaugeHeight: heightHistory } : undefined;
    return {
      gauge: gauge ?? null,
      latest: latest ?? [],
      forecast: flow?.forecast ?? [],
      ...(history !== undefined ? { history } : {}),
    };
  }

  // Kept as a result, not only its data, so the alerts carry their own status (#161).
  const alertsPending = cache.get(`nws:alerts:${point}`, cacheTtlMs.nwsAlerts, z.array(Alert), () =>
    nws.getAlerts(lat, lon),
  );

  const [weatherPoint, weather, current, alerts, display, ...named] = await Promise.all([
    trackLookup(
      'nws',
      cache.get(`nws:point:${point}`, cacheTtlMs.nwsPoint, WeatherPointPayload, () =>
        nws.getPoint(lat, lon),
      ),
    ),
    track(
      'nws',
      cache.get(`nws:forecast:${point}`, cacheTtlMs.nwsForecast, ForecastPoints, () =>
        nws.getHourlyForecast(lat, lon, FORECAST_HOURS_FETCHED),
      ),
    ),
    track(
      'nws',
      cache.get(`nws:current:${point}`, cacheTtlMs.nwsCurrent, CurrentWeatherPayload, () =>
        nws.getCurrent(lat, lon),
      ),
    ),
    track('nws', alertsPending),
    input.gaugeRef ? river(input.gaugeRef, true) : Promise.resolve(undefined),
    ...(input.flowGaugeRefs ?? []).map((ref) => river(ref)),
  ]);

  const start = Math.floor(deps.now().getTime() / HOUR) * HOUR;
  const times = Array.from({ length: FORECAST_HOURS }, (_, i) =>
    new Date(start + i * HOUR).toISOString(),
  );
  const weatherByTime = new Map((weather ?? []).map((p) => [Date.parse(p.time), p]));
  const displayHours = riverHours(times, display?.forecast ?? [], display?.latest ?? []);
  // Station readings are measurements; forecast-based current weather is not.
  const measured = [
    ...(current?.basis === 'station' ? current.readings : []),
    ...(display?.latest ?? []),
  ];
  const forecast: ForecastPoint[] = times.map((time, i) => {
    const w = weatherByTime.get(Date.parse(time));
    const r = displayHours[i];
    const point = {
      time,
      values: { ...w?.values, ...r?.values },
      provenance: { ...w?.provenance, ...r?.provenance },
      ...(w?.fog !== undefined ? { fog: w.fog } : {}),
      ...(w?.fogEntries ? { fogEntries: w.fogEntries } : {}),
    };
    return i === 0 ? withLatestMeasurements(point, measured) : point;
  });

  const flowSeries = (input.flowGaugeRefs ?? []).map((gaugeRef, i) => {
    const data = named[i];
    const hours = riverHours(times, data?.forecast ?? [], data?.latest ?? []);
    return {
      gaugeRef,
      ...(data?.gauge ? { name: data.gauge.name } : {}),
      points: times.map((time, h) => {
        const hour = hours[h];
        const flow = hour?.provenance.flow;
        const point: ForecastPoint = flow
          ? { time, values: { flow: hour?.values.flow ?? null }, provenance: { flow } }
          : { time, values: {}, provenance: {} };
        const flowReadings = (data?.latest ?? []).filter((reading) => reading.metric === 'flow');
        return h === 0 ? withLatestMeasurements(point, flowReadings) : point;
      }),
    };
  });

  const latestDisplay = display
    ? riverHours([times[0] as string], [], display.latest)[0]
    : undefined;
  const gaugeReadings = (display?.latest ?? []).filter(
    (r) => latestDisplay?.provenance[r.metric]?.asOf === r.observedAt,
  );

  // A trend for each metric the display gauge reports now (#73).
  const trends: Trend[] = TrendMetric.options
    .filter((metric) => gaugeReadings.some((r) => r.metric === metric))
    .map((metric): Trend => {
      const history = display?.history?.[metric];
      return history === null
        ? { metric, direction: 'unknown', reason: 'historyError' }
        : trendOf(metric, [...(history ?? []), ...(display?.latest ?? [])]);
    });

  // Each set-aside flow forecast, with its evidence and its hours, to show and never compare (#144).
  const setAside = (gaugeRef: GaugeRef, data: River | undefined): FlowSetAside[] => {
    if (!data) return [];
    const disagreement = flowDisagreement(times[0] as string, data.forecast, data.latest);
    if (!disagreement) return [];
    const byTime = new Map(data.forecast.map((p) => [Date.parse(p.time), p.values.flow]));
    const points = times.flatMap((time) => {
      const flow = byTime.get(Date.parse(time));
      return typeof flow === 'number' ? [{ time, flow }] : [];
    });
    return [{ gaugeRef, ...disagreement, points }];
  };
  const flowSetAside = [
    ...(input.gaugeRef ? setAside(input.gaugeRef, display) : []),
    ...(input.flowGaugeRefs ?? []).flatMap((ref, i) =>
      ref === input.gaugeRef ? [] : setAside(ref, named[i]),
    ),
  ];

  const alertsResult = await alertsPending;

  return {
    location: {
      lat,
      lon,
      timezone: weatherPoint?.timeZone ?? null,
      ...(weatherPoint?.place ? { place: weatherPoint.place } : {}),
    },
    ...(display?.gauge
      ? {
          gauge: {
            ref: display.gauge.ref,
            name: display.gauge.name,
            lat: display.gauge.lat,
            lon: display.gauge.lon,
          },
        }
      : {}),
    current: [...(current?.readings ?? []), ...gaugeReadings],
    trends,
    flowSetAside,
    ...(current ? { currentBasis: current.basis } : {}),
    ...(current?.station ? { station: current.station } : {}),
    forecast,
    flowSeries,
    daylight: solarDates(times, lon).map((date) => daylightTimes(date, lat, lon)),
    alerts: alerts ?? [],
    alertsStatus: {
      status: alertsResult.status,
      ...(alertsResult.status === 'error' ? {} : { fetchedAt: alertsResult.fetchedAt }),
    },
    sources: summarize(calls),
  };
}

// One status per source: an error anywhere wins, then stale, then ok. fetchedAt is the oldest data,
// lookups aside; a source with only lookups here supplied no data, so it has none.
function summarize(calls: readonly SourceCall[]): SourceStatus[] {
  const order: SourceStatus['id'][] = ['usgs', 'nwps', 'nws'];
  return order.flatMap((id) => {
    const used = calls.filter((c) => c.source === id);
    const mine = used.map((c) => c.result);
    if (mine.length === 0) return [];
    const failed = mine.find((r) => r.status === 'error');
    const stale = mine.find((r) => r.status === 'stale');
    const status = failed ? 'error' : stale ? 'stale' : 'ok';
    const times = used
      .flatMap(({ result, lookup }) =>
        lookup || result.status === 'error' ? [] : [result.fetchedAt],
      )
      .sort();
    const problem = failed ?? stale;
    return [
      {
        id,
        status,
        ...(times[0] ? { fetchedAt: times[0] } : {}),
        ...(problem ? { message: problem.error.message } : {}),
      },
    ];
  });
}
