import {
  type Alert,
  type DaylightTimes,
  type DisplaySystem,
  displayUnits,
  displayValue,
  disqualifyingQualifiers,
  type Freshness,
  freshness,
  type Qualifier,
  type Reading,
  type SourceId,
  type Trend,
  type TrendMetric,
  unitDecimals,
} from '@rowing/core';
import type { Conditions } from '../../lib/api.ts';
import {
  compassPoint,
  formatAge,
  formatDistanceKm,
  formatNumber,
  formatTime,
  metricName,
  tidyGaugeName,
  unitSymbol,
} from '../../lib/format.ts';
import { GAUGE_METRICS as FROM_GAUGE, gaugeUnreached } from '../../lib/gaugeStatus.ts';

// Turns a /conditions response into what the current conditions panel shows. Every gap says why
// it's a gap. Every value carries its source and time, which the panel gives on a tap, and a note
// that is always shown when the value is old, flagged, or a forecast (decision 0040).

// Metrics a gauge supplies, on a river or a lake. Weather metrics come from NWS.
const GAUGE_METRICS = ['waterTemp', 'flow', 'gaugeHeight'] as const;
const WEATHER_METRICS = ['airTemp', 'windSpeed', 'windGust', 'windDirection'] as const;
// Water temperature first: cold water is the most significant temperature risk.
const ROW_ORDER = [...GAUGE_METRICS, ...WEATHER_METRICS];

export type RowMetric = (typeof ROW_ORDER)[number];

export interface QualifierLabel {
  qualifier: Qualifier;
  label: string;
  disqualifying: boolean; // shown, but never compared against a limit
}

export interface ConditionRow {
  metric: RowMetric;
  label: string;
  // value: a reading. noValue: the source reported none. notReported: the gauge or station
  // doesn't measure it. noGauge: weather-only location. sourceError: the source failed.
  state: 'value' | 'noValue' | 'notReported' | 'noGauge' | 'sourceError';
  value?: string;
  unit?: string;
  message?: string;
  source?: string;
  observedAt?: string; // for a forecast, the hour the value is for
  forecastUpdatedAt?: string; // forecasts only; absent when it isn't known
  kind?: 'observation' | 'forecast';
  freshness?: Freshness; // absent when there's no reading, or its age can't be judged
  qualifiers: QualifierLabel[];
  notes: string[]; // always shown beside the value: old, flagged, or a forecast
  trend?: TrendLabel; // flow and gauge height, when there's a value
}

export interface TrendLabel {
  direction: Trend['direction'];
  text: string;
}

const LABELS: Record<RowMetric, string> = {
  waterTemp: 'Water temperature',
  flow: 'Flow',
  gaugeHeight: 'Gauge height',
  airTemp: 'Air temperature',
  windSpeed: 'Wind',
  windGust: 'Gusts',
  windDirection: 'Wind from',
};

const NO_VALUE: Record<RowMetric, string> = {
  waterTemp: 'No value reported',
  flow: 'No value reported',
  gaugeHeight: 'No value reported',
  airTemp: 'No value reported',
  windSpeed: 'No value reported',
  windGust: 'No gusts reported',
  windDirection: 'No direction reported',
};

const QUALIFIER_LABELS: Record<Qualifier, string> = {
  provisional: 'Provisional',
  estimated: 'Estimated',
  iceAffected: 'Ice affected',
  equipmentMalfunction: 'Equipment malfunction',
  unreliable: 'Flagged as possibly wrong',
  reversedFlow: 'Flowing backward',
};

const SOURCE_NAMES: Record<SourceId, string> = {
  usgs: 'USGS',
  nwps: 'the National Water Prediction Service',
  nws: 'the National Weather Service',
};

const isGaugeMetric = (metric: RowMetric) => FROM_GAUGE.includes(metric);

function sourceText(conditions: Conditions, reading: Reading, units: DisplaySystem): string {
  if (reading.source === 'usgs') {
    const name = conditions.gauge ? tidyGaugeName(conditions.gauge.name) : reading.sourceRef;
    return `USGS gauge: ${name ?? 'unknown'}`;
  }
  if (conditions.currentBasis === 'station' && conditions.station) {
    const { name, distanceKm } = conditions.station;
    return `NWS station: ${name}, ${formatDistanceKm(distanceKm, units)} away`;
  }
  return 'NWS forecast';
}

// As evaluation judges it: a measurement by when it was taken, a forecast by when it was updated
// (#164). A copy kept from before update times were sent has only the hour. That can show the
// forecast is too old, since it was updated before the hour ended, but never that it's fresh.
function readingFreshness(
  metric: RowMetric,
  kind: 'observation' | 'forecast',
  reading: Reading,
  now: string,
): Freshness | undefined {
  if (kind === 'observation') return freshness(metric, kind, reading.observedAt, now);
  if (reading.forecastUpdatedAt) return freshness(metric, kind, reading.forecastUpdatedAt, now);
  const byHour = freshness(metric, kind, reading.observedAt, now);
  return byHour === 'fresh' ? undefined : byHour;
}

function formatReading(metric: RowMetric, value: number, units: DisplaySystem) {
  if (metric === 'windDirection')
    return { value: compassPoint(value), unit: `${Math.round(value)}°` };
  const unit = displayUnits[units][metric];
  return { value: formatNumber(displayValue(metric, value, unit), unit), unit: unitSymbol(unit) };
}

const UNKNOWN_TREND: Record<Extract<Trend, { direction: 'unknown' }>['reason'], string> = {
  noReadings: 'no recent readings',
  shortHistory: 'less than 2 hours of recent readings',
  historyError: "couldn't load recent readings",
};

// "Rising 120 cfs per hour since 9:15 AM". Unknown is said as unknown, with why, and is never
// shown as stable (#73).
function trendLabel(
  conditions: Conditions,
  metric: TrendMetric,
  freshness: Freshness | undefined,
  { units, now }: { units: DisplaySystem; now: string },
): TrendLabel {
  const trend = conditions.trends.find((t) => t.metric === metric);
  const unknown = (why: string): TrendLabel => ({
    direction: 'unknown',
    text: `Trend unknown: ${why}`,
  });
  if (freshness === 'stale') return unknown('the latest reading is stale');
  if (freshness === 'future') return unknown('the latest reading is dated in the future');
  if (!trend) return unknown(UNKNOWN_TREND.noReadings);
  if (trend.direction === 'unknown') return unknown(UNKNOWN_TREND[trend.reason]);

  const unit = displayUnits[units][metric];
  const size = displayValue(metric, Math.abs(trend.ratePerHour), unit);
  const perHour = (amount: number) => `${formatNumber(amount, unit)} ${unitSymbol(unit)} per hour`;
  // A rate too small to show at display precision still isn't zero.
  const tiny = size === 0 && trend.ratePerHour !== 0;
  const rate = tiny ? `less than ${perHour(10 ** -unitDecimals[unit])}` : perHour(size);
  const since = `since ${formatTime(trend.from, now, conditions.location.timezone)}`;
  if (trend.direction === 'stable') {
    const sign = tiny || size === 0 ? '' : trend.ratePerHour > 0 ? '+' : '−';
    return { direction: 'stable', text: `Stable ${since} (${sign}${rate})` };
  }
  const verb = trend.direction === 'rising' ? 'Rising' : 'Falling';
  return { direction: trend.direction, text: `${verb} ${rate} ${since}` };
}

// Water temperature at a gauge that doesn't measure it is left out unless a limit needs it, as
// in the chart (#124); the card then explains why that limit is unknown.
export function conditionRows(
  conditions: Conditions,
  {
    units,
    now,
    waterTempNeeded = false,
    gaugeRef,
  }: {
    units: DisplaySystem;
    now: string;
    waterTempNeeded?: boolean;
    gaugeRef?: string | undefined; // the gauge the location was saved with
  },
): ConditionRow[] {
  const unreached = gaugeUnreached(conditions, gaugeRef);
  return ROW_ORDER.map((metric): ConditionRow => {
    const label = LABELS[metric];
    const reading = conditions.current.find((r) => r.metric === metric);
    // Assumes USGS is the only gauge source. A second one (UK EA, tide stations) should take
    // the source from the location's gauge ref instead.
    const source: SourceId = isGaugeMetric(metric) ? 'usgs' : 'nws';

    if (!reading) {
      const none = { metric, label, qualifiers: [], notes: [] };
      if (isGaugeMetric(metric) && unreached) {
        return { ...none, state: 'sourceError', message: "Couldn't reach the gauge" };
      }
      if (isGaugeMetric(metric) && !conditions.gauge && !gaugeRef) {
        return {
          ...none,
          state: 'noGauge',
          message: 'No gauge for this location (weather only)',
        };
      }
      if (conditions.sources.find((s) => s.id === source)?.status === 'error') {
        return {
          ...none,
          state: 'sourceError',
          message: `Couldn't load from ${SOURCE_NAMES[source]}`,
        };
      }
      return {
        ...none,
        state: 'notReported',
        message: isGaugeMetric(metric)
          ? `This gauge doesn't report ${metricName(metric)}`
          : `Not reported for this location`,
      };
    }

    const kind =
      reading.source === 'nws' && conditions.currentBasis === 'forecast'
        ? 'forecast'
        : 'observation';
    const judged = readingFreshness(metric, kind, reading, now);
    const qualifiers = (reading.qualifiers ?? []).map((qualifier) => ({
      qualifier,
      label: QUALIFIER_LABELS[qualifier],
      disqualifying: disqualifyingQualifiers.includes(qualifier),
    }));
    const shared = {
      metric,
      label,
      source: sourceText(conditions, reading, units),
      observedAt: reading.observedAt,
      ...(kind === 'forecast' && reading.forecastUpdatedAt
        ? { forecastUpdatedAt: reading.forecastUpdatedAt }
        : {}),
      kind,
      ...(judged ? { freshness: judged } : {}),
      qualifiers,
      notes: notesFor(reading, kind, judged, qualifiers, now, conditions.location.timezone),
    } as const;

    if (reading.value === null) return { ...shared, state: 'noValue', message: NO_VALUE[metric] };
    // NWS reports calm air as 0 m/s from 0°, which would otherwise read as "from N".
    const windSpeed = conditions.current.find((r) => r.metric === 'windSpeed')?.value;
    if (metric === 'windDirection' && windSpeed === 0) {
      return { ...shared, state: 'noValue', message: 'Calm, no direction' };
    }
    const value = {
      ...shared,
      state: 'value',
      ...formatReading(metric, reading.value, units),
    } as const;
    return metric === 'flow' || metric === 'gaugeHeight'
      ? { ...value, trend: trendLabel(conditions, metric, judged, { units, now }) }
      : value;
  }).filter(
    (row) => !(row.metric === 'waterTemp' && row.state === 'notReported' && !waterTempNeeded),
  );
}

// What must be seen without tapping: that a value is a forecast, old, or flagged by its source.
function notesFor(
  reading: Reading,
  kind: 'observation' | 'forecast',
  judged: Freshness | undefined,
  qualifiers: readonly QualifierLabel[],
  now: string,
  timeZone: string | null,
): string[] {
  const notCompared = 'Not compared against limits.';
  const notes: string[] = [];
  if (judged === 'future') {
    notes.push(
      `${kind === 'forecast' ? 'Forecast, not measured. ' : ''}Dated in the future, which points to a clock or source error. ${notCompared}`,
    );
  } else if (kind === 'forecast') {
    const updated = reading.forecastUpdatedAt
      ? `updated ${formatAge(reading.forecastUpdatedAt, now)}`
      : 'update time unknown';
    notes.push(
      judged === 'stale'
        ? `Old forecast, not measured: ${updated}. ${notCompared}`
        : 'Forecast, not measured.',
    );
  } else if (judged === 'stale') {
    const { observedAt } = reading;
    notes.push(
      `Old: measured ${formatTime(observedAt, now, timeZone)} (${formatAge(observedAt, now)}). ${notCompared}`,
    );
  }
  const flags = qualifiers.filter((q) => q.disqualifying).map((q) => q.label);
  if (flags.length > 0) {
    notes.push(
      `Flagged by ${SOURCE_NAMES[reading.source]}: ${flags.join(', ').toLowerCase()}. ${notCompared}`,
    );
  }
  return notes;
}

/** Readings that share a source and time, so it is given once for all of them. */
export interface MeasuredGroup {
  labels: string[];
  source: string;
  when: string; // "Observed 9:45 PM (35 min ago)", "For 10:00 PM, updated 4:20 PM (6 h ago)"
  qualifiers: string[]; // every one, including those that change nothing, such as Provisional
  trends: { label: string; text: string }[];
}

export function measuredGroups(
  rows: readonly ConditionRow[],
  now: string,
  timeZone: string | null,
): MeasuredGroup[] {
  const at = (time: string) => formatTime(time, now, timeZone);
  const groups = new Map<string, MeasuredGroup>();
  for (const row of rows) {
    if (!row.source || !row.observedAt) continue;
    // The hour a forecast is for says nothing about how old it is, so its update time is given too.
    const updated = row.forecastUpdatedAt
      ? `updated ${at(row.forecastUpdatedAt)} (${formatAge(row.forecastUpdatedAt, now)})`
      : 'update time unknown';
    const when =
      row.kind === 'forecast'
        ? `For ${at(row.observedAt)}, ${updated}`
        : `Observed ${at(row.observedAt)} (${formatAge(row.observedAt, now)})`;
    const qualifiers = row.qualifiers.map((q) => q.label);
    const key = [row.source, when, ...qualifiers].join('|');
    const group = groups.get(key) ?? {
      labels: [],
      source: row.source,
      when,
      qualifiers,
      trends: [],
    };
    group.labels.push(row.label);
    if (row.trend) group.trends.push({ label: row.label, text: row.trend.text });
    groups.set(key, group);
  }
  return [...groups.values()];
}

export interface SourceNotice {
  source: SourceId;
  status: 'stale' | 'error';
  name: string;
  fetchedAt?: string;
  message?: string;
}

/** Sources that failed (no data) or were served from an old cached copy. */
export function sourceNotices(conditions: Conditions): SourceNotice[] {
  return conditions.sources.flatMap((s): SourceNotice[] =>
    s.status === 'ok'
      ? []
      : [
          {
            source: s.id,
            status: s.status,
            name: s.id === 'usgs' ? 'USGS' : SOURCE_NAMES[s.id],
            ...(s.fetchedAt ? { fetchedAt: s.fetchedAt } : {}),
            ...(s.message ? { message: s.message } : {}),
          },
        ],
  );
}

/** "Starts Dec 25, 3:34 PM. No end time given.", or "Until 6:00 PM" once it has started. */
export function alertTimes(
  { onset, ends }: Pick<Alert, 'onset' | 'ends'>,
  now: string,
  timeZone: string | null,
): string {
  const starts =
    onset && Date.parse(onset) > Date.parse(now)
      ? `Starts ${formatTime(onset, now, timeZone)}`
      : null;
  if (!ends) return `${starts ? `${starts}. ` : ''}No end time given.`;
  const until = formatTime(ends, now, timeZone);
  return starts ? `${starts}, until ${until}` : `Until ${until}`;
}

/**
 * What to say about the alerts list as a whole. Only an answered request can say there are none;
 * a failed one says so, with the age of any list still shown.
 */
export function alertsNote({ alerts, alertsStatus }: Conditions, now: string): string {
  const { status, fetchedAt } = alertsStatus;
  const checked = fetchedAt ? formatAge(fetchedAt, now) : 'at an unknown time';
  if (status === 'ok') {
    return alerts.length > 0
      ? `Checked ${checked}.`
      : `No active weather alerts (checked ${checked}).`;
  }
  if (status === 'stale') {
    return alerts.length > 0
      ? `Couldn't check for new weather alerts. These were received ${checked}.`
      : `Couldn't check for new weather alerts. The last check, ${checked}, found none.`;
  }
  return alerts.length > 0
    ? "These may not be current: when they were received isn't known."
    : "Weather alerts couldn't be loaded, so any in effect aren't shown.";
}

/** Today's sunrise and sunset, by the location's local date. */
export function todaysDaylight(conditions: Conditions, now: string): DaylightTimes | undefined {
  // en-CA formats dates as YYYY-MM-DD.
  const localDate = new Date(now).toLocaleDateString('en-CA', {
    timeZone: conditions.location.timezone ?? undefined,
  });
  return conditions.daylight.find((d) => d.date === localDate);
}
