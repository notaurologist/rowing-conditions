import {
  civilDaylightSpan,
  type DaylightTimes,
  daylightWindowSpan,
  type EvaluationStatus,
  type ForecastPoint,
  type HourResult,
  isRowingHour,
  type Metric,
  type Threshold,
  type UnknownReason,
} from '@rowing/core';
import type { Conditions } from '../../lib/api.ts';
import { GAUGE_METRICS } from '../../lib/gaugeStatus.ts';
import { DOUBT_PHRASES, doubtReasons } from './doubtCopy.ts';
import type { LocationEvaluation } from './evaluateLocation.ts';
import { formatClock } from './periodCopy.ts';

// Each day's rowing hours as a bar (#185, decision 0040). Every day is on the same clock, in the
// location's own time, so an hour is directly below the same hour of the day before. The statuses,
// times and reasons come from the evaluation's periods; this module places them and words them.

const HOUR = 3_600_000;
const QUARTER = HOUR / 4;

export interface DayBar {
  from: number; // hours after midnight, by the clock on the wall
  to: number;
  status: EvaluationStatus;
  labels: string[]; // words for the bar, longest first; the first that fits is shown
  words: string; // for screen readers: "outside limits 7 AM to 12 PM: flow, wind"
}

export interface DayRow {
  date: string;
  name: string; // "Today", "Fri 25"
  note?: string; // "to noon": the forecast ends before the day does
  result: string; // "Within 7 AM to 12 PM", "No hours within limits"
  has: boolean; // some hours are within or probably within
  bars: DayBar[];
  now?: number; // today only, and only while it is on the clock
}

export interface ClockHour {
  date: string;
  hour: number; // hours after midnight that the forecast hour starts
}

export interface DayBarsModel {
  clock: { from: number; to: number; ticks: { at: number; label: string }[] };
  days: DayRow[]; // none without limits, or when no light is left
  hours: ClockHour[]; // one per forecast hour
  // One per forecast hour: "within limits", "outside limits: flow, wind". Empty without limits.
  statuses: string[];
}

export interface DayBarsInput {
  conditions: Pick<Conditions, 'daylight' | 'location'>;
  forecast: readonly ForecastPoint[];
  evaluated: LocationEvaluation | null;
  lat: number;
  lon: number;
  now: string;
  unreached?: readonly Metric[]; // missing because a gauge couldn't be reached (gaugeStatus.ts)
}

/** The date and the hours after midnight on the wall clock there. */
function wallClock(timeZone: string | null) {
  const format = new Intl.DateTimeFormat('en-CA', {
    timeZone: timeZone ?? undefined,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  return (ms: number): ClockHour => {
    const p = Object.fromEntries(format.formatToParts(ms).map((x) => [x.type, x.value]));
    return { date: `${p.year}-${p.month}-${p.day}`, hour: Number(p.hour) + Number(p.minute) / 60 };
  };
}

const tickLabel = (hour: number, first: boolean, last: boolean) => {
  if (hour === 12) return 'noon';
  const n = hour % 12 || 12;
  return first || last || n === 12 ? `${n} ${hour % 24 < 12 ? 'AM' : 'PM'}` : String(n);
};

/** "7 to 9 AM", "7 AM to 12 PM": AM or PM once when both ends share it. */
export function clockRange(start: string, end: string, timeZone: string | null): string {
  const a = formatClock(start, timeZone);
  const b = formatClock(end, timeZone);
  return `${a.slice(-2) === b.slice(-2) ? a.slice(0, -3) : a} to ${b}`;
}

// What an outside hour is outside of, in a word or two. The direction is named where the metric
// alone wouldn't say it.
const LIMIT_WORDS: Partial<Record<Metric, Record<Threshold['comparison'], string>>> = {
  flow: { max: 'flow', min: 'low flow' },
  gaugeHeight: { max: 'gauge height', min: 'low gauge height' },
  windSpeed: { max: 'wind', min: 'wind' },
  windGust: { max: 'gusts', min: 'gusts' },
  airTemp: { max: 'warm air', min: 'cold air' },
  waterTemp: { max: 'warm water', min: 'cold water' },
  combinedTempF: { max: 'air plus water temperature', min: 'air plus water temperature' },
  precipChance: { max: 'rain chance', min: 'rain chance' },
};
const METRIC_ORDER = Object.keys(LIMIT_WORDS) as Metric[];

const SHORT_NAMES: Partial<Record<Metric, string>> = {
  flow: 'flow',
  gaugeHeight: 'gauge height',
  windSpeed: 'wind',
  windGust: 'gust',
  airTemp: 'air temperature',
  waterTemp: 'water temperature',
  precipChance: 'rain',
};

const byMetric = (a: { metric: Metric }, b: { metric: Metric }) =>
  METRIC_ORDER.indexOf(a.metric) - METRIC_ORDER.indexOf(b.metric);
const unique = (words: string[]) => [...new Set(words)].join(', ');

function limitWords(
  failed: readonly { metric: Metric; thresholdId: string }[],
  thresholds: readonly Threshold[],
): string {
  return unique(
    [...failed].sort(byMetric).map(({ metric, thresholdId }) => {
      const comparison = thresholds.find((t) => t.id === thresholdId)?.comparison ?? 'max';
      return LIMIT_WORDS[metric]?.[comparison] ?? metric;
    }),
  );
}

function unknownWord(metric: Metric, reason: UnknownReason, unreached: readonly Metric[]): string {
  const name = SHORT_NAMES[metric] ?? metric;
  const gauge = GAUGE_METRICS.includes(metric);
  switch (reason) {
    case 'noSource':
      return unreached.includes(metric) ? 'couldn’t reach the gauge' : `no ${name} data here`;
    case 'missing':
      return gauge ? `no ${name} value` : `no ${name} forecast`;
    case 'noForecast':
      return `no ${name} forecast`;
    case 'stale':
      return `${name} data too old`;
    case 'qualified':
      return `${name} reading flagged`;
    case 'reversed':
      return 'river flowing backward';
    case 'forecastDisagrees':
      return 'flow forecast doesn’t match the gauge';
  }
}

function unknownWords(
  unknowns: readonly { metric: Metric; reason: UnknownReason }[],
  unreached: readonly Metric[],
): string {
  // Speed and gusts come from one forecast, so when both are missing it is said once.
  const wind = unknowns.filter((u) => u.metric === 'windSpeed').map((u) => u.reason);
  return unique(
    unknowns
      .filter((u) => !(u.metric === 'windGust' && wind.includes(u.reason)))
      .sort(byMetric)
      .map((u) => unknownWord(u.metric, u.reason, unreached)),
  );
}

const STATUS_WORDS: Record<EvaluationStatus, string> = {
  within: 'within limits',
  probablyWithin: 'probably within limits',
  outside: 'outside limits',
  unknown: 'unknown',
};

const withReason = (status: string, why: string) => (why ? `${status}: ${why}` : status);

// Words for a bar, longest first. Within bars need none: the row's words give their times. Where the
// whole day has one status, the row's words give that too, so the bar gives only the reason. A bar
// too short for its reason still names its status.
function barLabels(status: EvaluationStatus, why: string, mixed: boolean): string[] {
  if (status !== 'outside' && status !== 'unknown') return [];
  const short = status === 'outside' ? 'outside' : 'unknown';
  const labels = mixed
    ? [withReason(STATUS_WORDS[status], why), STATUS_WORDS[status], short]
    : [why, short];
  return [...new Set(labels.filter(Boolean))];
}

/** What the day comes to, in words. Days with no hour within say whether that is known. */
function dayResult(parts: readonly { status: EvaluationStatus; range: string }[]): string {
  const ranges = (status: EvaluationStatus) =>
    parts
      .filter((p) => p.status === status)
      .map((p) => p.range)
      .join(', ');
  const within = ranges('within');
  const probable = ranges('probablyWithin');
  if (within) return `Within ${within}${probable ? `, probably ${probable}` : ''}`;
  if (probable) return `Probably within ${probable}`;
  if (!parts.some((p) => p.status === 'unknown')) return 'No hours within limits';
  return parts.every((p) => p.status === 'unknown')
    ? 'Unknown'
    : 'No hours known to be within limits';
}

// First and last light on a date, on that date's clock. Light that never ends, or runs past
// midnight, reaches the edge of the day. Null when there is none.
function lightOn(day: DaylightTimes | undefined, wall: (ms: number) => ClockHour) {
  if (!day) return null;
  if (!day.civilDawn || !day.civilDusk) {
    return day.sun === 'alwaysDown' ? null : { from: 0, to: 24 };
  }
  const dawn = wall(Date.parse(day.civilDawn));
  const dusk = wall(Date.parse(day.civilDusk));
  return {
    from: dawn.date < day.date ? 0 : dawn.hour,
    to: dusk.date > day.date ? 24 : dusk.hour,
  };
}

export function dayBarsModel(input: DayBarsInput): DayBarsModel {
  const { conditions, forecast, evaluated, lat, lon, now, unreached = [] } = input;
  const tz = conditions.location.timezone;
  const wall = wallClock(tz);
  const nowMs = Date.parse(now);
  const today = wall(nowMs);
  const hours = forecast.map((p) => wall(Date.parse(p.time)));
  const thresholds = evaluated?.ruleSet.thresholds ?? [];

  // Each period, cut at midnight where light lasts that long. What is over is left out.
  const pieces = (evaluated?.timeline.hasLimits ? evaluated.periods : []).flatMap((period) => {
    const cut: { period: typeof period; date: string; start: number; end: number }[] = [];
    const end = Date.parse(period.end);
    let start = Date.parse(period.start);
    while (start < end) {
      const { date } = wall(start);
      let next = end;
      if (wall(end - 1).date !== date) {
        next = (Math.floor(start / QUARTER) + 1) * QUARTER;
        while (wall(next).date === date) next += QUARTER;
      }
      cut.push({ period, date, start, end: next });
      start = next;
    }
    return cut.filter((c) => c.end > nowMs);
  });

  const forecastEnd = Date.parse(forecast.at(-1)?.time ?? now) + HOUR;
  const lastDate = wall(forecastEnd - 1).date;
  // Whether the forecast stops while there is still light on its last day.
  const cutShort = (() => {
    const last = forecast.at(-1);
    if (!last || !evaluated) return false;
    const window = evaluated.ruleSet.daylight;
    const span = window
      ? daylightWindowSpan(last.time, lat, lon, window)
      : civilDaylightSpan(last.time, lat, lon);
    if (span.kind === 'allDay') return wall(forecastEnd).date === lastDate;
    return span.kind === 'span' && Date.parse(span.end) > forecastEnd;
  })();

  const days = [...new Set(pieces.map((p) => p.date))].map((date): DayRow => {
    const own = pieces.filter((p) => p.date === date);
    const has = own.some(
      (p) => p.period.status === 'within' || p.period.status === 'probablyWithin',
    );
    const mixed = own.some((p) => p.period.status !== own[0]?.period.status);
    const parts = own.map(({ period, start, end }) => ({
      status: period.status,
      range: clockRange(new Date(start).toISOString(), new Date(end).toISOString(), tz),
      why:
        period.status === 'outside'
          ? limitWords(
              period.reasons.filter((r) => r.kind === 'limit'),
              thresholds,
            )
          : period.status === 'unknown'
            ? unknownWords(
                period.reasons.filter((r) => r.kind === 'unknown'),
                unreached,
              )
            : doubtReasons(period.reasons.filter((r) => r.kind === 'doubtful'))
                .map((reason) => DOUBT_PHRASES[reason])
                .join(', '),
      from: wall(start).hour,
      to: wall(end).date === date ? wall(end).hour : 24,
    }));
    const morning = new Date(own[0]?.start ?? now);
    const local = (options: Intl.DateTimeFormatOptions) =>
      morning.toLocaleDateString('en-US', { timeZone: tz ?? undefined, ...options });
    const endsAt = wall(forecastEnd).hour;
    return {
      date,
      name:
        date === today.date
          ? 'Today'
          : `${local({ weekday: 'short' })} ${local({ day: 'numeric' })}`,
      ...(date === lastDate && cutShort
        ? {
            note: `to ${endsAt === 12 ? 'noon' : formatClock(new Date(forecastEnd).toISOString(), tz)}`,
          }
        : {}),
      result: dayResult(parts),
      has,
      bars: parts.map(({ status, range, why, from, to }) => ({
        from,
        to,
        status,
        labels: barLabels(status, why, mixed),
        words: withReason(`${STATUS_WORDS[status]} ${range}`, why),
      })),
      ...(date === today.date ? { now: today.hour } : {}),
    };
  });

  const spans = days.flatMap((d) => {
    const light = lightOn(
      conditions.daylight.find((x) => x.date === d.date),
      wall,
    );
    return light ? [light, ...d.bars] : d.bars;
  });
  const from = Math.floor(Math.min(24, ...spans.map((s) => s.from)));
  const to = Math.ceil(Math.max(0, ...spans.map((s) => s.to)));
  const step = to - from > 20 ? 6 : 3;
  const at = Array.from({ length: 25 }, (_, h) => h).filter(
    (h) => h % step === 0 && h >= from && h <= to,
  );

  // The selected hour in words. Its reason is always given here, however narrow its bar is.
  const hourStatus = (i: number, hour: number): string => {
    const result: HourResult | undefined = evaluated?.timeline.hours[i];
    if (!evaluated || !result) return '';
    if (!isRowingHour(result, { ruleSet: evaluated.ruleSet, lat, lon })) {
      if (evaluated.ruleSet.daylight) return 'outside limits: daylight window';
      return hour < 12 ? 'before first light' : 'after last light';
    }
    const why = {
      within: '',
      probablyWithin: doubtReasons(result.doubtful ?? [])
        .map((reason) => DOUBT_PHRASES[reason])
        .join(', '),
      outside: limitWords(
        result.failures.filter((f) => f.kind === 'limit'),
        thresholds,
      ),
      unknown: unknownWords(result.unknowns, unreached),
    }[result.status];
    return withReason(STATUS_WORDS[result.status], why);
  };

  return {
    clock: {
      from,
      to,
      ticks: at.map((h, i) => ({ at: h, label: tickLabel(h, i === 0, i === at.length - 1) })),
    },
    days: days.map((d) => {
      if (d.now === undefined || (d.now >= from && d.now <= to)) return d;
      const { now: _, ...rest } = d;
      return rest;
    }),
    hours,
    statuses: hours.map(({ hour }, i) => hourStatus(i, hour)),
  };
}

/** Where a wall-clock hour is on the bars, as a share of their width. */
export const clockShare = ({ from, to }: DayBarsModel['clock'], hour: number) =>
  (hour - from) / (to - from);

/**
 * Where the selected hour's line goes on its day: the start of the hour, so 9 AM lines up with the
 * clock's 9, or where its bar starts when that is later (at first light). Null when the hour isn't
 * on the clock.
 */
export function markAt(
  { clock, days, hours }: DayBarsModel,
  index: number,
): { date: string; at: number } | null {
  const picked = hours[index];
  const day = days.find((d) => d.date === picked?.date);
  if (!picked || !day) return null;
  const starts = day.bars
    .filter((b) => b.to > picked.hour && b.from < picked.hour + 1)
    .map((b) => Math.max(b.from, picked.hour));
  const at = starts.length > 0 ? Math.min(...starts) : picked.hour;
  return at < clock.from || at >= clock.to ? null : { date: day.date, at };
}

/** The forecast hour nearest a place on a day's bar, as an index. `share` is 0 to 1. */
export function hourAt({ clock, hours }: DayBarsModel, date: string, share: number): number | null {
  const wanted = clock.from + share * (clock.to - clock.from);
  let best: { index: number; off: number } | null = null;
  for (const [index, h] of hours.entries()) {
    if (h.date !== date) continue;
    const off = Math.abs(h.hour + 0.5 - wanted);
    if (!best || off < best.off) best = { index, off };
  }
  return best?.index ?? null;
}

const CHAR_WIDTH = 6.7; // --text-sm, with a little room
const LABEL_ROOM = 10; // around a label
const MARK_ROOM = 6; // between the selected hour's line and a label

/**
 * The longest of a bar's labels that fits, and the middle of the space it goes in, on the clock.
 * The selected hour's line cuts a bar in two; the label takes the wider side.
 */
export function barLabel(
  bar: Pick<DayBar, 'from' | 'to' | 'labels'>,
  clock: DayBarsModel['clock'],
  mark: number | null,
  plotWidth: number,
): { text: string; at: number } | null {
  const perHour = plotWidth / (clock.to - clock.from);
  let { from, to } = bar;
  if (mark !== null && mark > from && mark < to) {
    if (mark - from > to - mark) to = mark - MARK_ROOM / perHour;
    else from = mark + MARK_ROOM / perHour;
  }
  const room = (to - from) * perHour;
  const text = bar.labels.find((l) => l.length * CHAR_WIDTH + LABEL_ROOM <= room);
  return text ? { text, at: (from + to) / 2 } : null;
}
