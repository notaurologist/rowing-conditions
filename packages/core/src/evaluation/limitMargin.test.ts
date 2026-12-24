import { describe, expect, it } from 'vitest';
import type { Metric, Unit } from '../types/measurement.ts';
import type { ForecastPoint } from '../types/readings.ts';
import type { RuleSet, Threshold } from '../types/rules.ts';
import { toInternal } from '../units/units.ts';
import { evaluateHour } from './evaluate.ts';
import { limitMargin } from './limitMargin.ts';

const NOW = '2026-04-15T16:00:00Z';

function limit(
  id: string,
  metric: Metric,
  comparison: Threshold['comparison'],
  value: number,
  enteredUnit: Unit,
  boundary: Threshold['boundary'] = 'inclusive',
): Threshold {
  const internal = toInternal(metric, value, enteredUnit);
  return { id, metric, comparison, boundary, value: internal, enteredUnit };
}

// The hour as evaluateHour judges it, and the margin over all of its limits.
function marginOf(
  values: ForecastPoint['values'],
  thresholds: Threshold[],
  asOf = '2026-04-15T15:30:00Z',
) {
  const provenance: ForecastPoint['provenance'] = {};
  for (const metric of Object.keys(values) as (keyof typeof values)[])
    provenance[metric] = { kind: 'forecast', asOf, source: 'nws' };
  const ruleSet: RuleSet = {
    id: 'rs',
    name: 'Club A',
    boatClasses: [{ id: 'all', name: 'All boats' }],
    thresholds,
  };
  const hour = evaluateHour(
    { time: NOW, values, provenance },
    { ruleSet, boatClassId: 'all', lat: 42.6, lon: -72.55, now: NOW },
  );
  return { status: hour.status, margin: limitMargin(hour, thresholds) };
}
const cfs = (v: number) => ({ flow: toInternal('flow', v, 'cfs') });
const wind = (speed: number, gust: number) => ({
  windSpeed: toInternal('windSpeed', speed, 'mph'),
  windGust: toInternal('windGust', gust, 'mph'),
});

describe('limitMargin', () => {
  const windLimits = [
    limit('gust', 'windGust', 'max', 20, 'mph'),
    limit('wind', 'windSpeed', 'max', 10, 'mph'),
  ];
  const flowLimits = [
    limit('max', 'flow', 'max', 5000, 'cfs'),
    limit('min', 'flow', 'min', 1000, 'cfs'),
  ];

  it('is for the failing limit, even when another is closer', () => {
    const { status, margin } = marginOf(wind(14, 18), windLimits);
    expect(status).toBe('outside');
    expect(margin).toMatchObject({ thresholdId: 'wind', passes: false, gap: 4, limit: 10 });
    expect(marginOf(cfs(800), flowLimits).margin).toMatchObject({
      thresholdId: 'min',
      passes: false,
      gap: 200,
    });
  });

  it('is for the limit failed by the most when several fail, in either order', () => {
    expect(marginOf(wind(13, 27), windLimits).margin?.thresholdId).toBe('gust');
    expect(marginOf(wind(13, 27), windLimits.toReversed()).margin?.thresholdId).toBe('gust');
  });

  it('is for the closest limit when none fails, in either order', () => {
    expect(marginOf(wind(8, 17), windLimits).margin).toMatchObject({
      thresholdId: 'wind',
      passes: true,
      gap: 2,
    });
    expect(marginOf(cfs(1500), flowLimits).margin).toMatchObject({ thresholdId: 'min', gap: 500 });
    expect(marginOf(cfs(1500), flowLimits.toReversed()).margin?.thresholdId).toBe('min');
  });

  it('ranks limits entered in different units by the real gap', () => {
    const mixed = [
      limit('kcfs', 'flow', 'max', 5, 'kcfs'), // 1.0 away, but that is 1,000 cfs
      limit('cfs', 'flow', 'max', 4200, 'cfs'),
    ];
    expect(marginOf(cfs(4000), mixed).margin).toMatchObject({ thresholdId: 'cfs', gap: 200 });
  });

  it('measures the gap in the entered unit, as the status does', () => {
    const kcfs = [limit('k', 'flow', 'max', 25, 'kcfs')];
    const at = marginOf(cfs(25_040), kcfs);
    expect(at.status).toBe('probablyWithin'); // a forecast at its limit is close to it (#168)
    expect(at.margin).toMatchObject({ passes: true, gap: 0, unit: 'kcfs' });
    const over = marginOf(cfs(25_340), kcfs);
    expect(over.status).toBe('outside');
    expect(over.margin).toMatchObject({ passes: false, gap: 0.3, unit: 'kcfs' });
  });

  it.each(['max', 'min'] as const)('follows the boundary of a %s limit at the limit', (c) => {
    for (const boundary of ['inclusive', 'exclusive'] as const) {
      const { status, margin } = marginOf(cfs(800), [limit('f', 'flow', c, 800, 'cfs', boundary)]);
      expect(margin).toMatchObject({ gap: 0, passes: boundary === 'inclusive' });
      const met = c === 'max' ? 'probablyWithin' : 'within'; // close to a maximum (#168)
      expect(status).toBe(boundary === 'inclusive' ? met : 'outside');
    }
  });

  it('has no margin for a value evaluation did not compare', () => {
    expect(marginOf({}, flowLimits).margin).toBeNull();
    const stale = marginOf(cfs(800), flowLimits, '2026-04-13T00:00:00Z');
    expect(stale.status).toBe('unknown');
    expect(stale.margin).toBeNull();
  });

  it('considers only the limits it is given', () => {
    const hour = marginOf(wind(14, 18), windLimits.slice(0, 1));
    expect(hour.margin?.thresholdId).toBe('gust');
  });
});
