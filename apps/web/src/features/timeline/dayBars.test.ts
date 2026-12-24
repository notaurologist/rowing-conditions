import {
  type DaylightWindow,
  daylightTimes,
  type ForecastPoint,
  type RuleSet,
  type SavedLocation,
  toInternal,
} from '@rowing/core';
import { describe, expect, it } from 'vitest';
import type { Conditions } from '../../lib/api.ts';
import { barLabel, clockRange, dayBarsModel, hourAt, markAt } from './dayBars.ts';
import { evaluateLocation } from './evaluateLocation.ts';

const HOUR = 3_600_000;
const NEW_YORK = 'America/New_York';
const place = { lat: 42.6, lon: -72.55 };

interface Local {
  date: string; // "10-26"
  hour: number;
}
// An hour's wind and flow. Limits: wind at most 12 mph, flow at most 20,000 cfs. Null is missing.
type Hourly = (at: Local) => { wind?: number | null; flow?: number | null };

const ruleSet = (daylight?: DaylightWindow): RuleSet => ({
  id: 'rs',
  name: 'Club A',
  boatClasses: [{ id: 'all', name: 'All boats' }],
  thresholds: [
    {
      id: 'flow',
      metric: 'flow',
      comparison: 'max',
      boundary: 'inclusive',
      value: toInternal('flow', 20_000, 'cfs'),
      enteredUnit: 'cfs',
    },
    {
      id: 'wind',
      metric: 'windSpeed',
      comparison: 'max',
      boundary: 'inclusive',
      value: toInternal('windSpeed', 12, 'mph'),
      enteredUnit: 'mph',
    },
  ],
  ...(daylight ? { daylight } : {}),
});

/** 48 hours from `now`, through the app's own evaluation. */
function build(
  now: string,
  hourly: Hourly = () => ({}),
  options: { at?: typeof place; timeZone?: string; daylight?: DaylightWindow } = {},
) {
  const { at = place, timeZone = NEW_YORK } = options;
  const start = Math.floor(Date.parse(now) / HOUR) * HOUR;
  const local = (ms: number) => {
    const [date = '', hour = ''] = new Date(ms)
      .toLocaleString('sv-SE', { timeZone })
      .slice(5)
      .split(' ');
    return { date, hour: Number(hour.slice(0, 2)) };
  };
  const asOf = new Date(start).toISOString();
  const forecast = Array.from({ length: 48 }, (_, i): ForecastPoint => {
    const { wind = 5, flow = 5000 } = hourly(local(start + i * HOUR));
    return {
      time: new Date(start + i * HOUR).toISOString(),
      values: {
        windSpeed: wind === null ? null : toInternal('windSpeed', wind, 'mph'),
        flow: flow === null ? null : toInternal('flow', flow, 'cfs'),
      },
      provenance: {
        windSpeed: { kind: 'forecast', asOf, source: 'nws' },
        flow: { kind: 'forecast', asOf, source: 'nwps' },
      },
    };
  });
  const dates = [0, 1, 2].map((d) =>
    new Date(start + d * 24 * HOUR).toLocaleDateString('en-CA', { timeZone }),
  );
  const conditions = {
    location: { ...at, timezone: timeZone },
    forecast,
    flowSeries: [],
    daylight: dates.map((date) => daylightTimes(date, at.lat, at.lon)),
  } as unknown as Conditions; // only the fields evaluation and the bars read
  const location: SavedLocation = { id: 'l', name: 'River', ...at, ruleSetIds: ['rs'] };
  const evaluated = evaluateLocation(conditions, location, ruleSet(options.daylight), now);
  return dayBarsModel({ conditions, forecast, evaluated, ...at, now });
}

type Model = ReturnType<typeof build>;
const results = (m: Model) => m.days.map((d) => [d.name, d.note, d.result].filter(Boolean));
const labels = (m: Model, day = 0) => m.days[day]?.bars.map((b) => [b.status, ...b.labels]);

// Monday, October 26, 2026, 8:35 AM. Civil dawn is 6:48 AM and dusk 6:20 PM.
const NOW = '2026-10-26T12:35:00.000Z';
const today = (h: Local) => h.date === '10-26';

describe('a day’s result in words', () => {
  it('gives the hours within limits, and where the forecast stops', () => {
    expect(results(build(NOW))).toEqual([
      ['Today', 'Within 8 AM to 6:20 PM'],
      ['Tue 27', 'Within 6:49 AM to 6:18 PM'],
      ['Wed 28', 'to 8 AM', 'Within 6:51 to 8 AM'],
    ]);
  });

  it('lists several windows, with AM or PM once when both ends share it', () => {
    const m = build(NOW, (h) => ({ wind: h.hour >= 12 && h.hour < 16 ? 20 : 5 }));
    expect(m.days[0]?.result).toBe('Within 8 AM to 12 PM, 4 to 6:20 PM');
    expect(labels(m)).toEqual([
      ['within'],
      ['outside', 'outside limits: wind', 'outside limits', 'outside'],
      ['within'],
    ]);
  });

  it('says probably within, alone or after hours that are plainly within', () => {
    // 16,000 cfs is over 75% of the limit (decision 0036).
    const all = build(NOW, () => ({ flow: 16_000 }));
    expect(all.days[0]?.result).toBe('Probably within 8 AM to 6:20 PM');
    expect(all.days[0]?.bars[0]?.words).toBe(
      'probably within limits 8 AM to 6:20 PM: flow forecast close to the limit',
    );
    const later = build(NOW, (h) => ({ flow: h.hour >= 14 ? 16_000 : 5000 }));
    expect(later.days[0]?.result).toBe('Within 8 AM to 2 PM, probably 2 to 6:20 PM');
  });

  it('says no hours are within when every hour is outside, with the reasons on the bar', () => {
    const m = build(NOW, (h) => (today(h) ? { wind: 20, flow: 25_000 } : {}));
    expect(m.days[0]).toMatchObject({ result: 'No hours within limits', has: false });
    expect(labels(m)).toEqual([['outside', 'flow, wind', 'outside']]);
  });

  it('says unknown when no hour is known, with what is missing', () => {
    const m = build(NOW, (h) => ({ wind: today(h) ? null : 5 }));
    expect(m.days[0]?.result).toBe('Unknown');
    expect(labels(m)).toEqual([['unknown', 'no wind forecast', 'unknown']]);
  });

  it('never says no hours are within when some are unknown', () => {
    const m = build(NOW, (h) => ({ wind: h.hour < 12 ? 20 : null }));
    expect(m.days[0]?.result).toBe('No hours known to be within limits');
    expect(labels(m)).toEqual([
      ['outside', 'outside limits: wind', 'outside limits', 'outside'],
      ['unknown', 'unknown: no wind forecast', 'unknown'],
    ]);
  });

  it('keeps unknown hours on the bar beside hours that are within', () => {
    const m = build(NOW, (h) => ({ flow: h.hour < 12 ? 5000 : null }));
    expect(m.days[0]?.result).toBe('Within 8 AM to 12 PM');
    expect(labels(m)?.[1]).toEqual(['unknown', 'unknown: no flow value', 'unknown']);
  });

  it('never gives a verdict', () => {
    const m = build(NOW, (h) => ({ wind: h.hour < 10 ? 20 : h.hour < 12 ? null : 5 }));
    expect(JSON.stringify(m).toLowerCase()).not.toMatch(/\bsafe|unsafe|\bgo\b|recommend/);
  });
});

describe('the clock the days share', () => {
  it('runs from first light, rounded down, to last light, rounded up', () => {
    const m = build(NOW);
    expect(m.clock).toMatchObject({ from: 6, to: 19 });
    expect(m.clock.ticks.map((t) => t.label)).toEqual(['6 AM', '9', 'noon', '3', '6 PM']);
  });

  it('is long enough for June, when it is light from before 5 AM to after 9 PM', () => {
    const m = build('2026-06-20T08:10:00.000Z'); // 4:10 AM, before first light
    expect(m.clock).toMatchObject({ from: 4, to: 22 });
    expect(m.clock.ticks.map((t) => t.label)).toEqual(['6 AM', '9', 'noon', '3', '6', '9 PM']);
    expect(results(m).slice(0, 2)).toEqual([
      ['Today', 'Within 4:38 AM to 9:06 PM'],
      ['Sun 21', 'Within 4:38 AM to 9:06 PM'],
    ]);
  });

  it('keeps each hour at its own time of day when daylight saving time ends', () => {
    // Clocks go back at 2 AM on Sunday, November 1.
    const m = build('2026-10-31T12:35:00.000Z', (h) => ({ wind: h.hour >= 12 ? 20 : 5 }));
    expect(results(m)).toEqual([
      ['Today', 'Within 8 AM to 12 PM'],
      ['Sun 1', 'Within 5:55 AM to 12 PM'],
      ['Mon 2', 'to 7 AM', 'Within 5:56 to 7 AM'],
    ]);
    expect(m.days.map((d) => d.bars[0]?.to)).toEqual([12, 12, 7]);
    // 7 AM is under 7 AM, though 25 hours of forecast separate Saturday's from Sunday's.
    const nine = m.hours.flatMap((h, i) => (h.hour === 9 ? [i] : []));
    expect(nine).toEqual([1, 26]);
    expect(nine.map((i) => markAt(m, i)?.at)).toEqual([9, 9]);
  });

  it('keeps each hour at its own time of day when daylight saving time starts', () => {
    // Clocks go forward at 2 AM on Sunday, March 14, 2027.
    const m = build('2027-03-13T13:35:00.000Z', (h) => ({ wind: h.hour >= 12 ? 20 : 5 }));
    expect(m.days.map((d) => d.result)).toEqual([
      'Within 8 AM to 12 PM',
      'Within 6:37 AM to 12 PM',
      'Within 6:35 to 9 AM',
    ]);
    expect(m.hours.flatMap((h, i) => (h.hour === 9 ? [i] : []))).toEqual([1, 24]);
    // There is no 2 AM that Sunday, so a tap there takes an hour beside it.
    const wide = { ...m, clock: { ...m.clock, from: 0, to: 24 } };
    expect(m.hours[hourAt(wide, '2027-03-14', 2.5 / 24) ?? -1]?.hour).toBeOneOf([1, 3]);
  });

  it('runs the whole day where it never gets dark, with each day cut at midnight', () => {
    const m = build(
      '2026-06-21T14:10:00.000Z',
      () => ({}),
      { at: { lat: 69.65, lon: 18.96 }, timeZone: 'Europe/Oslo' }, // Tromsø, 4:10 PM
    );
    expect(m.clock).toMatchObject({ from: 0, to: 24 });
    expect(m.clock.ticks.map((t) => t.label)).toEqual(['12 AM', '6', 'noon', '6', '12 AM']);
    expect(m.days.map((d) => d.bars.map((b) => [b.from, b.to]))).toEqual([
      [[16, 24]],
      [[0, 24]],
      [[0, 16]],
    ]);
    expect(m.days[2]?.note).toBe('to 4 PM');
  });

  it('follows a rule set’s own daylight window, however short', () => {
    const daylight = { minutesBeforeSunrise: 0, minutesAfterSunset: -615 };
    const m = build(NOW, () => ({}), { daylight });
    expect(m.days[0]?.result).toBe('Within 7:18 to 7:34 AM');
    expect(m.days[0]?.name).toBe('Tue 27');
    expect(m.statuses[0]).toBe('outside limits: daylight window');
  });
});

describe('today', () => {
  it('has the time now', () => {
    const m = build(NOW);
    expect(m.days[0]?.now).toBeCloseTo(8 + 35 / 60, 5);
    expect(m.days[1]?.now).toBeUndefined();
  });

  it('has no mark before the clock starts, and no row after last light', () => {
    expect(build('2026-10-26T08:35:00.000Z').days[0]).not.toHaveProperty('now'); // 4:35 AM
    // 6:30 PM: the hour under way had light until 6:20, which is over.
    expect(build('2026-10-26T22:30:00.000Z').days[0]?.name).toBe('Tue 27');
  });
});

describe('the selected hour', () => {
  const m = build(NOW, (h) => ({
    wind: h.hour >= 12 && h.hour < 14 ? 20 : 5,
    flow: h.hour === 15 ? null : h.hour === 16 ? 16_000 : 5000,
  }));

  it('gives its status and always its reason', () => {
    expect([0, 4, 7, 8].map((i) => m.statuses[i])).toEqual([
      'within limits',
      'outside limits: wind',
      'unknown: no flow value',
      'probably within limits: flow forecast close to the limit',
    ]);
  });

  it('says night is before first light or after last light, not a status', () => {
    expect(m.statuses[12]).toBe('after last light'); // 8 PM
    expect(m.statuses[20]).toBe('before first light'); // 4 AM
  });

  it('is marked where it starts, on its own day', () => {
    expect(markAt(m, 1)).toEqual({ date: '2026-10-26', at: 9 });
    expect(markAt(m, 25)).toEqual({ date: '2026-10-27', at: 9 });
  });

  it('is marked at first light when that comes partway through it', () => {
    const at = markAt(m, 22)?.at ?? 0; // 6 AM tomorrow, with light from 6:49
    expect(at).toBeCloseTo(6 + 49 / 60, 1);
  });

  it('has no mark at night', () => {
    expect(markAt(m, 14)).toBeNull(); // 10 PM
  });

  it('is found from a place on a day', () => {
    const at = (date: string, hour: number) => m.hours[hourAt(m, date, (hour - 6) / 13) ?? -1];
    expect(at('2026-10-27', 9.2)).toEqual({ date: '2026-10-27', hour: 9 });
    expect(at('2026-10-26', 6)).toEqual({ date: '2026-10-26', hour: 8 }); // the first there is
    expect(at('2026-10-28', 18)).toEqual({ date: '2026-10-28', hour: 7 }); // the last
  });

  it('says nothing about limits without a rule set', () => {
    const none = dayBarsModel({
      conditions: { location: { ...place, timezone: NEW_YORK }, daylight: [] },
      forecast: [{ time: '2026-10-26T12:00:00.000Z', values: {}, provenance: {} }],
      evaluated: null,
      ...place,
      now: NOW,
    });
    expect(none).toMatchObject({ days: [], statuses: [''] });
  });
});

describe('barLabel', () => {
  const clock = { from: 6, to: 18, ticks: [] };
  const names = ['outside limits: flow, wind', 'outside limits'];
  const label = (from: number, to: number, mark: number | null = null) =>
    barLabel({ from, to, labels: names }, clock, mark, 343);

  it('gives the longest words that fit, or none', () => {
    expect(label(6, 13)?.text).toBe(names[0]);
    expect(label(6, 10)?.text).toBe(names[1]);
    expect(label(6, 8)).toBeNull();
  });

  it('moves to the wider side of the selected hour’s line', () => {
    expect(label(6, 18, 8.5)?.at).toBeGreaterThan(13);
    expect(label(6, 18, 16.5)?.at).toBeLessThan(12);
    expect(label(6, 13, 9.5)?.text).toBeUndefined();
  });
});

it('gives a range with AM or PM once when both ends share it', () => {
  const range = (a: string, b: string) => clockRange(a, b, NEW_YORK);
  expect(range('2026-10-26T11:00:00.000Z', '2026-10-26T13:00:00.000Z')).toBe('7 to 9 AM');
  expect(range('2026-10-26T11:00:00.000Z', '2026-10-26T16:00:00.000Z')).toBe('7 AM to 12 PM');
});
