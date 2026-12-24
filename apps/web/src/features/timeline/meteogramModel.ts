import {
  combinedTempF,
  type DaylightTimes,
  type DisplaySystem,
  displayUnits,
  displayValue,
  type EvaluationStatus,
  type FogEntry,
  type FogKind,
  type ForecastPoint,
  hourLightLevel,
  type LimitMargin,
  limitMargin,
  type Metric,
  type SavedLocation,
  type Threshold,
  temperatureDifference,
  type Unit,
} from '@rowing/core';
import type { Conditions } from '../../lib/api.ts';
import { compassPoint, formatNumber, unitSymbol } from '../../lib/format.ts';
import { DOUBT_PHRASES, doubtReasons } from './doubtCopy.ts';
import type { LocationEvaluation } from './evaluateLocation.ts';
import { dayLabel, formatClock } from './periodCopy.ts';

// The rowing meteogram: every element on one 48-hour axis, each in its customary form.
// River flow is a hydrograph, wind a band from sustained speed to gusts with direction arrows,
// air and water temperature lines, rain chance bars. Each limit is a line, and the part
// past it is hatched. This module turns
// a /conditions response and its evaluation into what the chart draws; it does no rendering.
// Positions along the time axis are in hours from the start of the first forecast hour.

const HOUR = 3_600_000;

export interface MeteogramPoint {
  time: string;
  value: number | null; // display unit; null draws a gap
  // The current hour's value is a measurement and the next hour's a forecast. The chart shows it
  // as the measured dot rather than joining it to the forecast line.
  measured?: true;
}

export interface MeteogramSeries {
  metric: Metric;
  role: 'main' | 'gust' | 'setAside'; // setAside: a doubted flow forecast, dashed (#144, decision 0020)
  points: MeteogramPoint[];
}

export interface MeteogramLimit {
  thresholdId: string;
  metric: Metric;
  comparison: Threshold['comparison'];
  value: number; // in the row's display unit
  label: string; // "limit 3,100", "gust limit 15"
}

export type RowId =
  | 'flow'
  | 'gaugeHeight'
  | 'wind'
  | 'airTemp'
  | 'waterTemp'
  | 'combinedTempF'
  | 'rain';

export interface MeteogramRow {
  id: RowId;
  label: string;
  sub: string; // what the marks are, when they need saying, and a named gauge; often empty
  kind: 'line' | 'band' | 'bars' | 'message';
  message?: string;
  unit: string;
  series: MeteogramSeries[];
  limits: MeteogramLimit[];
  domain: [number, number];
  arrows?: { index: number; degrees: number }[];
  // offScale: the measurement is far outside the forecast's range and is drawn at the edge.
  observed?: { value: number; at: number; label: string; offScale?: 'above' | 'below' };
  readouts: Readout[]; // one per hour
}

/** A row's value for one hour, shown above its plot. */
export interface Readout {
  value: string; // "3,090 cfs", "6, gusts 12 mph", "no value"
  notes: ReadoutNote[]; // the margin to the limit, reasons for doubt, wind direction
}

export interface ReadoutNote {
  text: string;
  // outside: the value fails a limit. doubt: a reason the app doubts the value (decision 0020).
  tone?: 'outside' | 'doubt';
}

/** The whole readout in one line: "3,090 cfs · 10 under · close to limit". */
export function readoutText({ value, notes }: Readout): string {
  return [value, ...notes.map((n) => n.text)].join(' · ');
}

export interface StatusStrip {
  ruleSetId: string;
  name: string;
  sub: string; // the boat class when the rule set has several, else "all limits"
  selected: boolean;
  // From the same periods as the windows: rowing hours only, cut at dawn and dusk to the minute,
  // so night is blank and the edges match the windows. Empty: no limits to compare.
  // words: the hours, and for probably within, why.
  spans: { from: number; to: number; status: EvaluationStatus; words: string }[];
}

export interface MeteogramModel {
  // light: Twilight, then night
  hours: { time: string; label: string; light: string; fog: FogWords; wind: WindWords }[];
  rows: MeteogramRow[];
  light: { from: number; to: number; light: 'twilight' | 'night' }[];
  // One strip per attached rule set, in the location's order. The selected one also drives the
  // limit lines and windows.
  statuses: StatusStrip[];
  windows: { from: number; to: number; probable?: boolean }[]; // probable: probably within
  days: { at: number; label: string }[];
  ticks: { at: number; label: string }[];
  defaultHour: number; // the next window, or the first hour without one
}

/**
 * The hour the readout shows, as an index into `hours`. `chosen` is the time of the hour the
 * person picked, not its index, so it stays on that hour when new data moves the hours along
 * (#177). With none picked, or once that hour is no longer in the forecast, it is the next window.
 */
export function readoutHour(
  { hours, defaultHour }: Pick<MeteogramModel, 'hours' | 'defaultHour'>,
  chosen: string | null,
): number {
  const index = chosen === null ? -1 : hours.findIndex((h) => h.time === chosen);
  return index === -1 ? defaultHour : index;
}

export interface MeteogramInput {
  conditions: Conditions;
  location: SavedLocation;
  units: DisplaySystem;
  now: string;
  evaluated: LocationEvaluation | null;
  // Every attached rule set's evaluation, for the status strips. Omitted: just `evaluated`.
  alongside?: readonly LocationEvaluation[];
}

type RowSpec = {
  id: RowId;
  label: string;
  metrics: Metric[];
  unitMetric: Exclude<Metric, 'windDirection'>;
};

const fmt = (value: number, unit: Unit) => formatNumber(value, unit);

function valueAt(point: ForecastPoint, metric: Metric, unit: Unit): number | null {
  if (metric === 'combinedTempF') {
    const { airTemp, waterTemp } = point.values;
    return typeof airTemp === 'number' && typeof waterTemp === 'number'
      ? combinedTempF(airTemp, waterTemp)
      : null;
  }
  const v = point.values[metric];
  return typeof v === 'number' ? displayValue(metric, v, unit) : null;
}

function hasValues(forecast: readonly ForecastPoint[], metric: Metric): boolean {
  return forecast.some(
    (p) =>
      valueAt(p, metric, displayUnits.us[metric === 'windDirection' ? 'windSpeed' : metric]) !==
      null,
  );
}

// The current hour holds a measurement (withLatestMeasurements in the API) and the next a forecast.
function measuredThenForecast(forecast: readonly ForecastPoint[], metric: Metric): boolean {
  return (
    forecast[0]?.provenance[metric]?.kind === 'observation' &&
    forecast[1]?.provenance[metric]?.kind === 'forecast'
  );
}

// The scale for a row: data, limits and the measurement all fit, padded so lines clear the edges.
function domainOf(values: number[], floorAtZero: boolean): [number, number] {
  if (values.length === 0) return [0, 1];
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const pad = Math.max((hi - lo) * 0.12, Math.abs(hi) * 0.02, 1);
  lo -= pad;
  hi += pad;
  if (floorAtZero) lo = Math.max(0, lo);
  return niceDomain(lo, hi);
}

// Widens a scale to round steps of 1, 2 or 5, so its top and bottom labels read as 25,000, not 22,177.
function niceDomain(lo: number, hi: number): [number, number] {
  const rough = (hi - lo) / 5;
  const magnitude = 10 ** Math.floor(Math.log10(rough));
  const norm = rough / magnitude;
  const step = (norm < 1.5 ? 1 : norm < 3 ? 2 : norm < 7 ? 5 : 10) * magnitude;
  return [Math.floor(lo / step) * step, Math.ceil(hi / step) * step];
}

// "4 over", or "4 over wind limit" when the row has several limits, with the limit's number when
// two are on the same metric ("200 below limit 1,000"). The numbers are in the unit the limit was
// entered in, which is named when it isn't the row's.
function marginWords(margin: LimitMargin, unit: Unit, limits: readonly MeteogramLimit[]): string {
  const { metric, comparison, passes, gap, limit } = margin;
  const entered = margin.unit === unit ? '' : ` ${unitSymbol(margin.unit)}`;
  const kind = LIMIT_KINDS[metric] ?? 'limit';
  const numbered = limits.filter((l) => l.metric === metric).length > 1;
  const name = numbered ? `${kind} ${fmt(limit, margin.unit)}${entered}` : kind;
  const several = limits.length > 1;
  // Exactly at the limit is within or outside depending on how it's worded ("at most", "below").
  if (gap === 0) return `at ${several ? name : 'limit'}${passes ? '' : ', outside'}`;
  const [met, past] = comparison === 'max' ? ['under', 'over'] : ['above', 'below'];
  const amount = `${fmt(gap, margin.unit)}${numbered ? '' : entered} ${passes ? met : past}`;
  return several ? `${amount} ${name}` : amount;
}

const LIMIT_KINDS: Partial<Record<Metric, string>> = {
  windSpeed: 'wind limit',
  windGust: 'gust limit',
};

// Twilight and night spans from the exact civil dawn, sunrise, sunset and civil dusk, so a
// half-hour twilight isn't lost between hourly samples. Falls back to hourly light levels when
// a day has no sunrise or sunset (polar day or night).
const EVENTS = [
  ['civilDawn', 'twilight'],
  ['sunrise', 'daylight'],
  ['sunset', 'twilight'],
  ['civilDusk', 'night'],
] as const;
type Light = 'daylight' | 'twilight' | 'night';
const BEFORE: Record<(typeof EVENTS)[number][0], Light> = {
  civilDawn: 'night',
  sunrise: 'twilight',
  sunset: 'daylight',
  civilDusk: 'twilight',
};

function lightSpans(
  daylight: readonly DaylightTimes[],
  start: number,
  hours: number,
  lat: number,
  lon: number,
) {
  const exact = (() => {
    const events: { time: number; key: (typeof EVENTS)[number][0]; light: Light }[] = [];
    for (const day of daylight) {
      if (day.sun !== 'risesAndSets') return null;
      for (const [key, light] of EVENTS) {
        const time = day[key];
        if (time === null) return null;
        events.push({ time: Date.parse(time), key, light });
      }
    }
    events.sort((a, b) => a.time - b.time);
    const firstAfter = events.findIndex((e) => e.time > start);
    const first = events[firstAfter];
    if (!first) return null;
    let light: Light = events[firstAfter - 1]?.light ?? BEFORE[first.key];
    const spans: { from: number; to: number; light: Light }[] = [];
    let from = 0;
    for (const e of events.slice(firstAfter)) {
      const at = (e.time - start) / HOUR;
      if (at >= hours) break;
      spans.push({ from, to: at, light });
      light = e.light;
      from = at;
    }
    spans.push({ from, to: hours, light });
    return spans;
  })();
  const spans =
    exact ??
    Array.from({ length: hours }, (_, i) => {
      const level = hourLightLevel(new Date(start + i * HOUR).toISOString(), lat, lon);
      return { from: i, to: i + 1, light: (level === 'dark' ? 'night' : level) as Light };
    });
  return spans;
}

// The light levels an hour passes through, in words, so light isn't conveyed by shading alone.
// The NWS forecaster's fog call in words (#42). Context only: it never affects status. An hour
// the forecast doesn't cover is unknown, never "no fog".
export interface FogWords {
  state: 'fog' | 'none' | 'unknown';
  text: string; // "Patchy freezing fog", "No fog forecast", "Fog forecast unknown"
}

const FOG_KIND: Record<FogKind, string> = {
  fog: 'fog',
  freezing_fog: 'freezing fog',
  ice_fog: 'ice fog',
};

const FOG_COVERAGE: Record<string, (fog: string) => string> = {
  patchy: (fog) => `patchy ${fog}`,
  areas: (fog) => `areas of ${fog}`,
  widespread: (fog) => `widespread ${fog}`,
  isolated: (fog) => `isolated ${fog}`,
  scattered: (fog) => `scattered ${fog}`,
  slight_chance: (fog) => `slight chance of ${fog}`,
  chance: (fog) => `chance of ${fog}`,
  likely: (fog) => `${fog} likely`,
  definite: (fog) => fog,
  unspecified: (fog) => fog,
};

function fogEntryWords({ kind, coverage }: FogEntry): string {
  const fog = FOG_KIND[kind];
  return FOG_COVERAGE[coverage]?.(fog) ?? `${fog} (${coverage.replaceAll('_', ' ')})`;
}

// Air temperature above the dew point, an input to fog (#42). Shown as a number only: the app
// doesn't turn it into a fog forecast.
export function dewPointGapWords(gapC: number, unit: 'degC' | 'degF'): string {
  const gap = temperatureDifference(gapC, unit);
  if (gap <= 0) return 'at dew point';
  return `${formatNumber(gap, unit)}° above dew point`;
}

// Names every kind of fog the hour lists, freezing first (#164). A copy kept from before kinds were
// sent has only the coverage, which was of plain fog.
export function fogWords({ fog, fogEntries }: Pick<ForecastPoint, 'fog' | 'fogEntries'>): FogWords {
  if (fog === undefined) return { state: 'unknown', text: 'Fog forecast unknown' };
  if (fog === null) return { state: 'none', text: 'No fog forecast' };
  const entries: FogEntry[] = fogEntries ?? [{ kind: 'fog', coverage: fog }];
  const text = [...new Set(entries.map(fogEntryWords))].join(', ');
  return { state: 'fog', text: text.charAt(0).toUpperCase() + text.slice(1) };
}

// The hour's wind for the wind map: which way it blows, and in words. Context only. A missing
// direction is unknown, never calm, and draws no arrows.
export interface WindWords {
  toward: number | null; // degrees the wind blows toward; null: no arrows (calm or unknown)
  text: string; // "12, gusts 18 mph, from NW", "calm", "8 mph, direction unknown", "no forecast"
}

export function windWords(point: ForecastPoint, unit: Unit): WindWords {
  const speed = valueAt(point, 'windSpeed', unit);
  const gust = valueAt(point, 'windGust', unit);
  const from = point.values.windDirection;
  if (speed === null) return { toward: null, text: 'no forecast' };
  const gusts = gust === null || gust <= speed ? '' : `, gusts ${fmt(gust, unit)}`;
  if (speed === 0 && gusts === '') return { toward: null, text: 'calm' };
  const amount = `${fmt(speed, unit)}${gusts} ${unitSymbol(unit)}`;
  if (typeof from !== 'number') return { toward: null, text: `${amount}, direction unknown` };
  return { toward: (from + 180) % 360, text: `${amount}, from ${compassPoint(from)}` };
}

function hourLight(spans: readonly { from: number; to: number; light: Light }[], i: number) {
  const levels = spans.filter((s) => s.from < i + 1 && s.to > i).map((s) => s.light);
  const words = levels.filter((l, k) => l !== levels[k - 1]).join(', then ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function meteogramModel(input: MeteogramInput): MeteogramModel {
  const { conditions, location, units, now, evaluated } = input;
  const alongside = input.alongside ?? (evaluated ? [evaluated] : []);
  // Flow comes from the selected rule set's gauge when it names one, the same series it is
  // evaluated against. Every other metric is the same in both.
  const forecast = evaluated?.forecast ?? conditions.forecast;
  const flowGauge = evaluated?.flowGauge ?? null;
  // A flow forecast set aside for disagreeing with the gauge (#82), for whichever gauge the flow
  // row shows. Drawn dashed; evaluation counts it only as a doubted value (probably within or
  // outside, decision 0020).
  const setAside = conditions.flowSetAside.find(
    (f) => f.gaugeRef === (flowGauge?.ref ?? location.gaugeRef),
  );
  const timeZone = conditions.location.timezone;
  const n = forecast.length;
  const start = n > 0 ? Date.parse(forecast[0]?.time ?? now) : Date.parse(now);
  const at = (time: string) => (Date.parse(time) - start) / HOUR;

  const thresholds = evaluated?.timeline.hasLimits
    ? evaluated.ruleSet.thresholds.filter(
        (t) =>
          t.boatClassIds === undefined || t.boatClassIds.includes(evaluated.evaluation.boatClassId),
      )
    : [];

  const hasGauge = conditions.gauge !== undefined || location.gaugeRef !== undefined;
  const specs: RowSpec[] = [];
  specs.push({ id: 'flow', label: 'River flow', metrics: ['flow'], unitMetric: 'flow' });
  if (thresholds.some((t) => t.metric === 'gaugeHeight')) {
    specs.push({
      id: 'gaugeHeight',
      label: 'Gauge height',
      metrics: ['gaugeHeight'],
      unitMetric: 'gaugeHeight',
    });
  }
  specs.push({
    id: 'wind',
    label: 'Wind',
    metrics: ['windSpeed', 'windGust'],
    unitMetric: 'windSpeed',
  });
  specs.push({
    id: 'airTemp',
    label: 'Air temperature',
    metrics: ['airTemp'],
    unitMetric: 'airTemp',
  });
  // Water temperature without values is shown only when a limit needs it, to explain unknowns.
  const waterLimit = thresholds.some(
    (t) => t.metric === 'waterTemp' || t.metric === 'combinedTempF',
  );
  if (hasGauge && (waterLimit || hasValues(forecast, 'waterTemp')))
    specs.push({
      id: 'waterTemp',
      label: 'Water temperature',
      metrics: ['waterTemp'],
      unitMetric: 'waterTemp',
    });
  if (thresholds.some((t) => t.metric === 'combinedTempF')) {
    specs.push({
      id: 'combinedTempF',
      label: 'Air + water',
      metrics: ['combinedTempF'],
      unitMetric: 'combinedTempF',
    });
  }
  specs.push({
    id: 'rain',
    label: 'Rain chance',
    metrics: ['precipChance'],
    unitMetric: 'precipChance',
  });

  const nowAt = Math.max(0, at(now));
  const current = (metric: Metric) => {
    // A named gauge's latest measurement is in its first hour (withLatestMeasurements).
    if (metric === 'flow' && flowGauge) {
      const first = forecast[0];
      const provenance = first?.provenance.flow;
      const value = first?.values.flow;
      return provenance?.kind === 'observation' && typeof value === 'number'
        ? { metric, value, observedAt: provenance.asOf }
        : undefined;
    }
    const reading = conditions.current.find((r) => r.metric === metric);
    // Without a fresh station, the API's current weather is the forecast's current hour: no dot.
    if (reading?.source === 'nws' && conditions.currentBasis !== 'station') return undefined;
    return reading;
  };

  const rows: MeteogramRow[] = specs.map((spec) => {
    const unit = displayUnits[units][spec.unitMetric];
    const symbol = unitSymbol(unit);
    const empty = {
      series: [],
      limits: [],
      domain: [0, 1] as [number, number],
      readouts: [],
      unit: symbol,
    };

    if (spec.id === 'flow' && !hasGauge && !flowGauge) {
      return {
        ...empty,
        id: spec.id,
        label: spec.label,
        sub: '',
        kind: 'message',
        message: 'No gauge for this location (weather only).',
      };
    }
    if (!spec.metrics.some((m) => hasValues(forecast, m))) {
      const message =
        spec.id === 'waterTemp'
          ? 'Not measured at this gauge.'
          : spec.id === 'flow' && flowGauge
            ? `No flow values from ${flowGauge.name}.`
            : 'No forecast values.';
      return { ...empty, id: spec.id, label: spec.label, sub: '', kind: 'message', message };
    }

    const series: MeteogramSeries[] = spec.metrics
      .filter((m) => hasValues(forecast, m))
      .map((metric) => ({
        metric,
        role: metric === 'windGust' ? 'gust' : 'main',
        points: forecast.map((p, i) => ({
          time: p.time,
          value: valueAt(p, metric, unit),
          ...(i === 0 && measuredThenForecast(forecast, metric) ? { measured: true as const } : {}),
        })),
      }));
    if (spec.id === 'flow' && setAside) {
      const byTime = new Map(setAside.points.map((p) => [Date.parse(p.time), p.flow]));
      series.push({
        metric: 'flow',
        role: 'setAside',
        points: forecast.map((p) => {
          const flow = byTime.get(Date.parse(p.time));
          return {
            time: p.time,
            value: flow === undefined ? null : displayValue('flow', flow, unit),
          };
        }),
      });
    }

    const rowThresholds = thresholds.filter((t) => spec.metrics.includes(t.metric));
    const limits: MeteogramLimit[] = rowThresholds.map((t) => {
      const value = t.metric === 'combinedTempF' ? t.value : displayValue(t.metric, t.value, unit);
      const prefix = LIMIT_KINDS[t.metric] ?? 'limit';
      const degree =
        spec.id === 'airTemp' || spec.id === 'waterTemp' || spec.id === 'combinedTempF' ? '°' : '';
      return {
        thresholdId: t.id,
        metric: t.metric,
        comparison: t.comparison,
        value,
        label: `${prefix} ${fmt(value, unit)}${degree}`,
      };
    });

    const reading =
      spec.id === 'wind'
        ? current('windSpeed')
        : spec.metrics[0]
          ? current(spec.metrics[0])
          : undefined;
    let observed: MeteogramRow['observed'];
    if (reading && reading.value !== null && spec.id !== 'rain' && spec.id !== 'combinedTempF') {
      const value = displayValue(reading.metric, reading.value, unit);
      const clock = formatClock(reading.observedAt, timeZone);
      const degree = spec.id === 'airTemp' || spec.id === 'waterTemp' ? '°' : '';
      const label =
        spec.id === 'wind' && value === 0
          ? 'calm'
          : `${fmt(value, unit)}${degree} measured ${clock}`;
      observed = { value, at: Number(nowAt.toFixed(2)), label };
    }

    const values = series
      .flatMap((s) => s.points.map((p) => p.value))
      .filter((v): v is number => v !== null);
    const base = [...values, ...limits.map((l) => l.value)];
    // A measurement far outside the forecast is drawn at the
    // edge with an arrow instead, so a forecast that missed doesn't flatten into one line.
    if (observed && base.length > 0) {
      const lo = Math.min(...base);
      const hi = Math.max(...base);
      // Off scale: further outside the forecast than half its span or a quarter of its size.
      const slack = Math.max((hi - lo) * 0.5, Math.abs(hi) * 0.25, 1);
      if (observed.value > hi + slack) {
        observed = { ...observed, offScale: 'above', label: `${observed.label} ↑` };
      } else if (observed.value < lo - slack) {
        observed = { ...observed, offScale: 'below', label: `${observed.label} ↓` };
      }
    }
    const domain: [number, number] =
      spec.id === 'rain'
        ? [0, 100]
        : domainOf(
            [...base, ...(observed && !observed.offScale ? [observed.value] : [])],
            spec.id === 'flow' || spec.id === 'wind',
          );

    const main = series.find((s) => s.role === 'main');
    const gust = series.find((s) => s.role === 'gust');
    const doubtful = series.find((s) => s.role === 'setAside');
    // From the evaluation's own hours, so a margin can't contradict the hour's status. Null for a
    // value it didn't compare (missing, stale or flagged).
    const marginAt = (i: number) => {
      const hour = evaluated?.timeline.hours[i];
      return hour ? limitMargin(hour, rowThresholds) : null;
    };
    // Why a flow forecast that meets its limit is only probably within (decision 0036). Names the
    // limit it's close to (the lowest, if several) when the row has more than one and the margin
    // beside it is for another.
    const closeAt = (i: number, margin: LimitMargin | null) => {
      const hour = evaluated?.timeline.hours[i];
      const ids = (hour?.doubtful ?? [])
        .filter((d) => d.reason === 'closeToLimit' && spec.metrics.includes(d.metric))
        .map((d) => d.thresholdId);
      const lowest = limits
        .filter((l) => ids.includes(l.thresholdId))
        .sort((a, b) => a.value - b.value)[0];
      if (!lowest || margin?.gap === 0) return null; // "at limit" already says so
      const named = limits.length > 1 && margin?.thresholdId !== lowest.thresholdId;
      return named ? `close to ${lowest.label}` : 'close to limit';
    };
    const direction = forecast.map((p) => p.values.windDirection);

    const readouts = forecast.map((_, i): Readout => {
      const v = main?.points[i]?.value ?? null;
      const measured = main?.points[i]?.measured === true;
      const gap = marginAt(i);
      const notes: ReadoutNote[] = [];
      const margin = () => {
        if (!gap) return;
        const text = marginWords(gap, unit, limits);
        notes.push(gap.passes ? { text } : { text, tone: 'outside' });
      };
      if (spec.id === 'wind') {
        const g = gust?.points[i]?.value ?? null;
        if (v === null && g === null) return { value: 'no value', notes };
        const speed = v === null ? '–' : fmt(v, unit);
        // A station often reports no gust, which leaves the forecast's beside a measured speed.
        if (measured) {
          const gustToo = g === null || gust?.points[i]?.measured;
          notes.push({ text: gustToo ? 'measured' : 'speed measured' });
        }
        margin();
        const d = direction[i];
        if (typeof d === 'number' && v !== 0) notes.push({ text: `from ${compassPoint(d)}` });
        const gusts = g === null ? '' : `, gusts ${fmt(g, unit)}`;
        return { value: `${speed}${gusts} ${symbol}`, notes };
      }
      if (v === null) {
        const f = doubtful?.points[i]?.value;
        if (typeof f !== 'number') return { value: 'no value', notes };
        notes.push({ text: 'NWPS forecast', tone: 'doubt' });
        const close = closeAt(i, null);
        if (close) notes.push({ text: close, tone: 'doubt' });
        return { value: `${fmt(f, unit)} ${symbol}`, notes };
      }
      if (measured) notes.push({ text: 'measured' });
      margin();
      // The gauge's latest reading is flagged or null, so nothing says whether they match (#169).
      if (spec.id === 'flow' && forecast[i]?.provenance.flow?.unconfirmed)
        notes.push({ text: "gauge can't confirm", tone: 'doubt' });
      const close = closeAt(i, gap);
      if (close) notes.push({ text: close, tone: 'doubt' });
      if (spec.id === 'airTemp') {
        const air = forecast[i]?.values.airTemp;
        const dew = forecast[i]?.values.dewPoint;
        if (typeof air === 'number' && typeof dew === 'number')
          notes.push({ text: dewPointGapWords(air - dew, unit === 'degC' ? 'degC' : 'degF') });
      }
      return {
        value: unit === 'percent' ? `${fmt(v, unit)}%` : `${fmt(v, unit)} ${symbol}`,
        notes,
      };
    });

    const sub = [
      ...(gust ? ['speed to gusts'] : []),
      ...(spec.id === 'flow' && flowGauge ? [`gauge: ${flowGauge.name}`] : []),
      ...(doubtful ? ["dashed: NWPS forecast, doesn't match the gauge"] : []),
    ].join(' · ');

    return {
      id: spec.id,
      label: spec.label,
      sub,
      kind: spec.id === 'rain' ? 'bars' : spec.id === 'wind' ? 'band' : 'line',
      unit: symbol,
      series,
      limits,
      domain,
      ...(spec.id === 'wind'
        ? {
            arrows: direction
              .map((d, index) => ({ index, degrees: d ?? 0, ok: typeof d === 'number' }))
              .filter((a) => a.index % 3 === 1 && a.ok)
              .map(({ index, degrees }) => ({ index, degrees })),
          }
        : {}),
      ...(observed ? { observed } : {}),
      readouts,
    };
  });

  // Status spans for each rule set, one per period, the span of the chart each covers.
  const statuses: StatusStrip[] = alongside.map((e) => {
    const clock = (t: string) => formatClock(t, timeZone);
    const spans: StatusStrip['spans'] = (e.timeline.hasLimits ? e.periods : [])
      .map((p) => ({
        from: Math.max(0, at(p.start)),
        to: Math.min(n, at(p.end)),
        status: p.status,
        words: [
          `${dayLabel(p.start, now, timeZone)} ${clock(p.start)} to ${clock(p.end)}`,
          ...(p.status === 'probablyWithin'
            ? doubtReasons(p.reasons.filter((r) => r.kind === 'doubtful')).map(
                (reason) => DOUBT_PHRASES[reason],
              )
            : []),
        ].join(', '),
      }))
      .filter((s) => s.to > s.from);
    return {
      ruleSetId: e.ruleSet.id,
      name: e.ruleSet.name,
      sub: e.ruleSet.boatClasses.length > 1 ? e.boatClassName : 'all limits',
      selected: e.ruleSet.id === evaluated?.ruleSet.id,
      spans,
    };
  });

  const windows: MeteogramModel['windows'] = [];
  if (evaluated?.timeline.hasLimits) {
    // Within windows, and probable ones with dashed edges (decision 0020).
    for (const p of evaluated.periods) {
      if (p.status !== 'within' && p.status !== 'probablyWithin') continue;
      if (Date.parse(p.end) <= Date.parse(now)) continue;
      windows.push({
        from: Math.max(0, at(p.start)),
        to: Math.min(n, at(p.end)),
        ...(p.status === 'probablyWithin' ? { probable: true } : {}),
      });
    }
  }

  const local = (time: string, opts: Intl.DateTimeFormatOptions) =>
    new Date(time).toLocaleString('en-US', { timeZone: timeZone ?? undefined, ...opts });
  const localHour = (time: string) => Number(local(time, { hour: 'numeric', hourCycle: 'h23' }));
  const days: MeteogramModel['days'] = [];
  const ticks: MeteogramModel['ticks'] = [];
  forecast.forEach((p, i) => {
    const h = localHour(p.time);
    if (i === 0 || h === 0)
      days.push({
        at: i,
        label: `${local(p.time, { weekday: 'short' })} ${local(p.time, { day: 'numeric' })}`,
      });
    if (h !== 0 && h % 6 === 0)
      ticks.push({ at: i, label: h === 12 ? 'noon' : formatClock(p.time, timeZone) });
  });

  const light = lightSpans(conditions.daylight, start, n, location.lat, location.lon);
  const hours = forecast.map((p, i) => ({
    time: p.time,
    label: `${dayLabel(p.time, now, timeZone)} ${formatClock(p.time, timeZone)}`,
    light: hourLight(light, i),
    fog: fogWords(p),
    wind: windWords(p, displayUnits[units].windSpeed),
  }));
  const firstWindow = windows[0];
  const defaultHour = firstWindow ? Math.min(n - 1, Math.max(0, Math.floor(firstWindow.from))) : 0;

  return {
    hours,
    rows,
    light: light.filter(
      (s): s is { from: number; to: number; light: 'twilight' | 'night' } => s.light !== 'daylight',
    ),
    statuses,
    windows,
    days,
    ticks,
    defaultHour,
  };
}
