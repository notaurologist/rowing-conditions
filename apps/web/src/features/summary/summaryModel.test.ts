import { type RuleSet, type SavedLocation, toInternal } from '@rowing/core';
import { describe, expect, it } from 'vitest';
import montague from '../../../test/fixtures/conditions-montague.json' with { type: 'json' };
import type { Conditions } from '../../lib/api.ts';
import { evaluateLocation } from '../timeline/evaluateLocation.ts';
import { headlineParts, summaryModel } from './summaryModel.ts';

const NOW = '2026-10-26T12:35:00.000Z'; // 8:35 AM in Turners Falls
const location: SavedLocation = {
  id: 'l',
  name: 'Turners Falls',
  lat: 42.6,
  lon: -72.55,
  gaugeRef: 'usgs:USGS-01170500',
  ruleSetIds: ['rs'],
};
const clubA: RuleSet = {
  id: 'rs',
  name: 'Club A',
  boatClasses: [{ id: 'small', name: '1x and 2x' }],
  thresholds: [
    {
      id: 'flow',
      metric: 'flow',
      comparison: 'max',
      boundary: 'inclusive',
      value: toInternal('flow', 3100, 'cfs'),
      enteredUnit: 'cfs',
    },
    {
      id: 'gust',
      metric: 'windGust',
      comparison: 'max',
      boundary: 'inclusive',
      value: toInternal('windGust', 15, 'mph'),
      enteredUnit: 'mph',
    },
    {
      id: 'air',
      metric: 'airTemp',
      comparison: 'min',
      boundary: 'inclusive',
      value: toInternal('airTemp', 35, 'degF'),
      enteredUnit: 'degF',
    },
  ],
};

// The recorded weather forecast was issued at 1:40 AM, so it goes stale (12 h) at 1:40 PM.
// Later times in these tests use a fresher copy.
function fresh(): Conditions {
  const conditions = structuredClone(montague) as Conditions;
  for (const p of conditions.forecast) {
    for (const prov of Object.values(p.provenance)) {
      if (prov?.source === 'nws') prov.asOf = '2026-10-26T20:00:00.000Z';
    }
  }
  return conditions;
}

function summary(
  ruleSet: RuleSet | null = clubA,
  options: { now?: string; conditions?: Conditions } = {},
) {
  const conditions = options.conditions ?? (structuredClone(montague) as Conditions);
  const now = options.now ?? NOW;
  return summaryModel({
    conditions,
    evaluated: evaluateLocation(conditions, location, ruleSet ?? undefined, now),
    now,
  });
}

// The recorded forecast settles at 3,090 cfs, close to Club A's 3,100, so its windows are probable
// (#168). Plain ones are under "window endings".
describe('headlineParts', () => {
  it('splits the time from the answer', () => {
    expect(headlineParts('Within limits tomorrow, 7 AM to 12 PM')).toEqual({
      lead: 'Within limits tomorrow',
      main: '7 AM to 12 PM',
    });
    expect(headlineParts('Probably within limits now, until 2 PM, then unknown')).toEqual({
      lead: 'Probably within limits now',
      main: 'until 2 PM, then unknown',
    });
  });

  it('splits an answer with no hours from the time it covers', () => {
    const rest = 'from dawn to dusk in the next 48 hours';
    for (const main of ['No hours within limits', 'No hours known to be within limits'])
      expect(headlineParts(`${main} ${rest}`)).toEqual({ main, rest });
  });

  it('leaves any other headline whole, even with a comma in a rule set’s name', () => {
    const text = 'Within, the club has no limits for All boats yet';
    expect(headlineParts(text)).toEqual({ main: text });
  });
});

describe('summaryModel headline', () => {
  it('names the next window', () => {
    expect(summary().headline).toBe('Probably within limits today, 2 PM to 6:20 PM');
  });

  it('says when the window is under way', () => {
    expect(summary(clubA, { now: '2026-10-26T19:00:00.000Z', conditions: fresh() }).headline).toBe(
      'Probably within limits now, until 6:20 PM',
    );
  });

  it('names the day of a later window', () => {
    // After today's window closes, the next is tomorrow's.
    const conditions = fresh();
    expect(summary(clubA, { now: '2026-10-27T00:00:00.000Z', conditions }).headline).toBe(
      'Probably within limits tomorrow, 6:49 AM to 6:18 PM',
    );
  });

  it('says when no rowing hour is within the limits', () => {
    const strict = structuredClone(clubA);
    const flow = strict.thresholds[0];
    if (flow) flow.value = toInternal('flow', 2000, 'cfs');
    expect(summary(strict).headline).toBe(
      'No hours within limits from dawn to dusk in the next 48 hours',
    );
  });

  it('explains a missing rule set and a rule set without limits', () => {
    expect(summary(null)).toMatchObject({
      headline: 'No limits to compare against yet',
      detail: ['Enter your club’s limits, or your own, to see when conditions are within them.'],
    });
    expect(summary({ ...clubA, thresholds: [] })).toMatchObject({
      headline: 'Club A has no limits for 1x and 2x yet',
      detail: ['Enter your or your club’s limits to see when conditions are within them.'],
    });
  });
});

describe('summaryModel detail', () => {
  it('says nothing more under a plain answer', () => {
    const roomy = structuredClone(clubA);
    if (roomy.thresholds[0]) roomy.thresholds[0].value = toInternal('flow', 20_000, 'cfs');
    const s = summary(roomy);
    expect(s.headline).toMatch(/^Within limits /);
    expect(s.detail).toEqual([]);
  });

  it('never gives a verdict', () => {
    const all = [summary(), summary(null)]
      .flatMap((s) => [s.headline, ...s.detail])
      .join(' ')
      .toLowerCase();
    expect(all).not.toMatch(/\bsafe\b|\bunsafe\b|go out|no go|good to go|row now/);
  });
});

describe('summaryModel with several rule sets', () => {
  it('leads with the selected rule set and gives each other one a sentence', () => {
    const conditions = structuredClone(montague) as Conditions;
    const clubB: RuleSet = {
      id: 'rs-b',
      name: 'Club B',
      boatClasses: [
        { id: 'small', name: '1x' },
        { id: 'big', name: 'Eights' },
      ],
      thresholds: [
        {
          ...(clubA.thresholds[0] as RuleSet['thresholds'][0]),
          value: toInternal('flow', 20, 'kcfs'),
          enteredUnit: 'kcfs',
        },
      ],
    };
    const empty: RuleSet = { ...clubB, id: 'rs-e', name: 'Club E', thresholds: [] };
    const a = evaluateLocation(conditions, location, clubA, NOW);
    const b = evaluateLocation(conditions, location, clubB, NOW, 'big');
    const e = evaluateLocation(conditions, location, empty, NOW);
    const result = summaryModel({
      conditions,
      evaluated: a,
      alongside: [a, b, e].flatMap((x) => x ?? []),
      now: NOW,
    });
    expect(result.headline).toBe(summary().headline);
    expect(result.others).toEqual([
      'Within Club B’s limits now, until 6:20 PM (Eights).',
      'Club E has no limits for 1x yet.',
    ]);
  });

  it('has no other sentences with one rule set', () => {
    expect(summary().others).toEqual([]);
  });
});

describe('summaryModel degrees of certainty (decision 0020)', () => {
  // Flow withheld after the current hour because the forecast disagrees with the gauge, with the
  // set-aside forecast at 2,000 cfs: under Club A's 3,100 cfs limit.
  function doubted(): Conditions {
    const conditions = structuredClone(montague) as Conditions;
    const asOf = '2026-10-26T12:15:00.000Z';
    for (const [i, p] of conditions.forecast.entries()) {
      if (i === 0) continue;
      p.values.flow = null;
      p.provenance.flow = {
        kind: 'observation',
        asOf,
        source: 'usgs',
        withheld: 'forecastDisagrees',
        setAside: { value: toInternal('flow', 2000, 'cfs'), asOf: '2026-10-26T10:00:00.000Z' },
      };
    }
    conditions.flowSetAside = [
      {
        gaugeRef: 'usgs:USGS-01170500',
        issuedAt: '2026-10-26T10:00:00.000Z',
        measured: toInternal('flow', 3750, 'cfs'),
        measuredAt: asOf,
        forecastForMeasurement: toInternal('flow', 2600, 'cfs'),
        points: [],
      },
    ];
    return conditions;
  }

  it('offers a probable window when no hour is plainly within, and says why', () => {
    const s = summary(clubA, { conditions: doubted() });
    expect(s.headline).toMatch(/^Probably within limits /);
    expect(s.detail).toEqual(['The flow forecast doesn’t match the gauge.']);
  });

  it('puts the caveat with every answer', () => {
    expect(summary().caveat).toBe(
      'Forecasts can be wrong. Check conditions on the water before you go.',
    );
    expect(summary(clubA, { conditions: doubted() }).caveat).toBe(
      'Forecasts can be wrong. Check conditions on the water before you go.',
    );
  });

  it('says no hours are known to be within when the rest are unknown, not that none are', () => {
    const conditions = doubted();
    for (const p of conditions.forecast) {
      const prov = p.provenance.flow;
      if (prov) delete prov.setAside;
    }
    expect(summary(clubA, { conditions }).headline).toBe(
      'No hours known to be within limits from dawn to dusk in the next 48 hours',
    );
  });
});

describe('summaryModel flow forecast close to the limit (#168)', () => {
  const CLOSE = 'The flow forecast is close to the limit.';
  const DISAGREES = 'The flow forecast doesn’t match the gauge.';
  const asOf = '2026-10-26T12:15:00.000Z';
  const flowClub = (id: string, name: string, cfs: number): RuleSet => ({
    ...clubA,
    id,
    name,
    thresholds: clubA.thresholds
      .slice(0, 1)
      .map((t) => ({ ...t, value: toInternal('flow', cfs, 'cfs') })),
  });
  // The gauge at `measured` now, then the forecast, set aside or not.
  function river(measured: number, forecast: number, setAside = false): Conditions {
    const conditions = structuredClone(montague) as Conditions;
    for (const [i, p] of conditions.forecast.entries()) {
      const value = toInternal('flow', forecast, 'cfs');
      const observation = { kind: 'observation', asOf, source: 'usgs' } as const;
      if (i === 0) {
        p.values.flow = toInternal('flow', measured, 'cfs');
        p.provenance.flow = observation;
      } else {
        p.values.flow = setAside ? null : value;
        p.provenance.flow = setAside
          ? { ...observation, withheld: 'forecastDisagrees', setAside: { value, asOf } }
          : { kind: 'forecast', asOf, source: 'nwps' };
      }
    }
    return conditions;
  }
  const says = (conditions: Conditions, ruleSets: RuleSet[]) => {
    const all = ruleSets.map((r) => evaluateLocation(conditions, location, r, NOW));
    return summaryModel({
      conditions,
      evaluated: all[0] ?? null,
      alongside: all.flatMap((e) => e ?? []),
      now: NOW,
    });
  };
  const a = flowClub('a', 'Club A', 20_000);

  it('gives only that reason when the forecast matches the gauge', () => {
    expect(says(river(16_000, 15_600), [a])).toMatchObject({
      headline: 'Within limits now, probably until 6:20 PM',
      detail: [CLOSE],
    });
  });

  it('has a probable window after the river was over the limit (December 23, 2026)', () => {
    expect(says(river(20_800, 15_600), [a])).toMatchObject({
      headline: 'Probably within limits today, 9 AM to 6:20 PM',
      detail: [CLOSE],
    });
  });

  it('gives both reasons when both apply, and one when only one does', () => {
    expect(says(river(9000, 16_000, true), [a]).detail).toEqual([DISAGREES, CLOSE]);
    expect(says(river(9000, 14_000, true), [a]).detail).toEqual([DISAGREES]);
    expect(says(river(14_000, 14_000), [a]).detail).toEqual([]);
  });

  it('says when the gauge can’t confirm the forecast, alone or close to the limit (#169)', () => {
    const UNCONFIRMED = 'The gauge can’t confirm the flow forecast.';
    const unconfirmed = (cfs: number) => {
      const conditions = river(9000, cfs);
      for (const p of conditions.forecast.slice(1)) {
        if (p.provenance.flow) p.provenance.flow.unconfirmed = true;
      }
      return conditions;
    };
    expect(says(unconfirmed(10_000), [a])).toMatchObject({
      headline: 'Within limits now, probably until 6:20 PM',
      detail: [UNCONFIRMED],
    });
    expect(says(unconfirmed(15_600), [a]).detail).toEqual([UNCONFIRMED, CLOSE]);
    // Another rule set gives only the reason the line above doesn't.
    const roomy = flowClub('b', 'Club B', 40_000);
    const others = (ruleSets: RuleSet[]) => says(unconfirmed(15_600), ruleSets).others;
    expect(others([a, roomy])).toEqual(['Within Club B’s limits now, probably until 6:20 PM.']);
    expect(others([roomy, a])).toEqual([
      `Within Club A’s limits now, probably until 6:20 PM. ${CLOSE}`,
    ]);
    const windOnly = { ...clubA, id: 'w', name: 'Club W', thresholds: clubA.thresholds.slice(2) };
    expect(others([windOnly, a])[0]).toContain(`${UNCONFIRMED} ${CLOSE}`);
  });

  it('gives another rule set only the reasons not already given', () => {
    const roomy = flowClub('b', 'Club B', 40_000);
    const matching = river(16_000, 15_600);
    const off = river(9000, 16_000, true);
    const sentence = (club: string) => `Within ${club}’s limits now, probably until 6:20 PM.`;
    expect(says(matching, [roomy, a]).others).toEqual([`${sentence('Club A')} ${CLOSE}`]);
    expect(says(matching, [a, flowClub('c', 'Club C', 19_000)]).others).toEqual([
      sentence('Club C'),
    ]);
    expect(says(off, [roomy, a]).others).toEqual([`${sentence('Club A')} ${CLOSE}`]);
    expect(says(off, [a, roomy]).others).toEqual([sentence('Club B')]);
  });
});

describe('summaryModel window endings (#167)', () => {
  const DOUBT = 'The flow forecast doesn’t match the gauge.';
  const asOf = '2026-10-26T12:15:00.000Z';
  const flowOnly: RuleSet = { ...clubA, thresholds: clubA.thresholds.slice(0, 1) };

  // One letter per hour from the recording's first, 8 AM: within, probably within, outside or
  // unknown. The last letter carries on to the end of the forecast.
  function flowing(spans: string): Conditions {
    const conditions = structuredClone(montague) as Conditions;
    for (const [i, p] of conditions.forecast.entries()) {
      const letter = spans[i] ?? spans.at(-1);
      const forecast = { kind: 'forecast', asOf, source: 'nwps' } as const;
      const withheld = { kind: 'observation', asOf, source: 'usgs' } as const;
      p.values.flow =
        letter === 'W' || letter === 'O'
          ? toInternal('flow', letter === 'W' ? 2000 : 4000, 'cfs')
          : null;
      p.provenance.flow =
        letter === 'P'
          ? {
              ...withheld,
              withheld: 'forecastDisagrees',
              setAside: { value: toInternal('flow', 2000, 'cfs'), asOf },
            }
          : letter === 'U'
            ? { ...withheld, withheld: 'noForecast' }
            : forecast;
    }
    return conditions;
  }
  const says = (spans: string, now = NOW) => {
    const s = summary(flowOnly, { conditions: flowing(spans), now });
    expect(s.caveat).toBe('Forecasts can be wrong. Check conditions on the water before you go.');
    expect(`${s.headline} ${s.detail.join(' ')}`).not.toMatch(/safe|go out|no go|good to go/i);
    return [s.headline, ...s.detail];
  };

  it.each([
    // Under way now
    ['outside', 'WWO', ['Within limits now, until 10 AM']],
    ['probable', 'WPPPPPO', ['Within limits now, probably until 2 PM', DOUBT]],
    ['unknown', 'WWU', ['Within limits now, unknown after 10 AM']],
    [
      'probable, unknown',
      'WPPPPPU',
      ['Within limits now, probably until 2 PM, then unknown', DOUBT],
    ],
    ['probable, within', 'WPPWWO', ['Within limits now, probably until 1 PM', DOUBT]],
    ['dusk', 'W', ['Within limits now, until 6:20 PM']],
    ['probable, dusk', 'WP', ['Within limits now, probably until 6:20 PM', DOUBT]],
    // Later
    ['outside', 'OOWWO', ['Within limits today, 10 AM to 12 PM']],
    ['probable', 'OOWWPPO', ['Within limits today, 10 AM to 12 PM, probably until 2 PM', DOUBT]],
    ['unknown', 'OOWWU', ['Within limits today, 10 AM to 12 PM, then unknown']],
    [
      'probable, unknown',
      'OOWWPPU',
      ['Within limits today, 10 AM to 12 PM, probably until 2 PM, then unknown', DOUBT],
    ],
  ])('within, then %s (%s)', (_, spans, expected) => {
    expect(says(spans)).toEqual(expected);
  });

  it.each([
    ['PPO', 'Probably within limits now, until 10 AM'],
    ['PPU', 'Probably within limits now, unknown after 10 AM'],
    ['OOPPO', 'Probably within limits today, 10 AM to 12 PM'],
    ['OOPPU', 'Probably within limits today, 10 AM to 12 PM, then unknown'],
  ])('a probable window (%s)', (spans, expected) => {
    expect(says(spans)).toEqual([expected, DOUBT]);
  });

  it('says a window at the end of the forecast stops because the forecast does', () => {
    // The recording's 48 hours end at 8 AM on Wednesday, in daylight.
    const tuesdayNight = '2026-10-28T01:00:00.000Z';
    const wednesday = '2026-10-28T11:15:00.000Z';
    const conditions = flowing('W');
    for (const p of conditions.forecast) {
      if (p.provenance.flow) p.provenance.flow.asOf = '2026-10-28T00:00:00.000Z';
    }
    const at = (now: string) => summary(flowOnly, { conditions, now }).headline;
    expect(at(tuesdayNight)).toBe(
      'Within limits tomorrow, 6:51 AM to 8 AM, when the forecast ends',
    );
    expect(at(wednesday)).toBe('Within limits now, until 8 AM, when the forecast ends');
  });

  it('ends another rule set’s sentence the same way, with the reason if it isn’t given above', () => {
    const conditions = flowing('WPPPPPU');
    const strict = structuredClone(flowOnly);
    if (strict.thresholds[0]) strict.thresholds[0].value = toInternal('flow', 1000, 'cfs');
    const clubB: RuleSet = { ...flowOnly, id: 'rs-b', name: 'Club B' };
    const othersFor = (selected: RuleSet) => {
      const all = [selected, clubB].map((r) => evaluateLocation(conditions, location, r, NOW));
      return summaryModel({
        conditions,
        evaluated: all[0] ?? null,
        alongside: all.flatMap((x) => x ?? []),
        now: NOW,
      }).others;
    };
    const sentence = 'Within Club B’s limits now, probably until 2 PM, then unknown.';
    expect(othersFor(flowOnly)).toEqual([sentence]);
    expect(othersFor(strict)).toEqual([`${sentence} ${DOUBT}`]);
  });
});
