import { describe, expect, it } from 'vitest';
import {
  barsPastLimit,
  chipCovers,
  isolatedHours,
  type LimitPlacementInput,
  longGaps,
  NARROWEST_PLOT,
  pastLimit,
  placeLimitLabels,
  scaleClear,
  WIDE_PLOT,
} from './chartGeometry.ts';

describe('pastLimit', () => {
  it('starts and ends each stretch where the line crosses the limit', () => {
    expect(pastLimit([0, 20, 20, 0], 10, 'max')).toEqual([
      [
        { at: 1, value: 10 },
        { at: 1.5, value: 20 },
        { at: 2.5, value: 20 },
        { at: 3, value: 10 },
      ],
    ]);
  });

  it('finds values under a minimum', () => {
    expect(pastLimit([40, 30, 40], 35, 'min')).toEqual([
      [
        { at: 1, value: 35 },
        { at: 1.5, value: 30 },
        { at: 2, value: 35 },
      ],
    ]);
  });

  it('counts a value exactly at the limit as not past it', () => {
    expect(pastLimit([10, 10, 10], 10, 'max')).toEqual([]);
    expect(pastLimit([10, 20], 10, 'max')).toEqual([
      [
        { at: 0.5, value: 10 },
        { at: 1.5, value: 20 },
      ],
    ]);
  });

  it('never draws across a gap', () => {
    expect(pastLimit([20, null, 20, 20], 10, 'max')).toEqual([
      [
        { at: 2.5, value: 20 },
        { at: 3.5, value: 20 },
      ],
      // An hour on its own is as wide as the hour.
      [
        { at: 0, value: 20 },
        { at: 1, value: 20 },
      ],
    ]);
    // A value after a gap has nothing before it to cross from.
    expect(pastLimit([0, null, 20, 30], 10, 'max')).toEqual([
      [
        { at: 2.5, value: 20 },
        { at: 3.5, value: 30 },
      ],
    ]);
  });

  it('keeps separate stretches apart', () => {
    expect(pastLimit([20, 0, 20], 10, 'max')).toHaveLength(2);
    expect(pastLimit([], 10, 'max')).toEqual([]);
  });
});

describe('gaps', () => {
  it('finds hours with a gap on both sides', () => {
    expect(isolatedHours([5, null, 6, 7, null, 8]).map((r) => r[0]?.at)).toEqual([0, 5]);
    expect(isolatedHours([5, 6])).toEqual([]);
  });

  it('finds gaps long enough to label, at either end too', () => {
    expect(longGaps([null, null, 1, null, 1, null, null, null], 2)).toEqual([
      { from: 0, to: 2 },
      { from: 5, to: 8 },
    ]);
    expect(longGaps([1, 2], 1)).toEqual([]);
  });
});

describe('barsPastLimit', () => {
  it('covers the whole hour of each bar past the limit', () => {
    expect(barsPastLimit([10, 60, null, 80], 50, 'max')).toEqual([
      [
        { at: 1, value: 60 },
        { at: 2, value: 60 },
      ],
      [
        { at: 3, value: 80 },
        { at: 4, value: 80 },
      ],
    ]);
  });
});

describe('placeLimitLabels', () => {
  const hours = (f: (i: number) => number | null) => Array.from({ length: 48 }, (_, i) => f(i));
  // A row 100 px high, scaled 0 to 100.
  const input = (
    limits: [value: number, label: string, comparison?: 'max' | 'min'][],
    ...lines: (number | null)[][]
  ): LimitPlacementInput => ({
    limits: limits.map(([value, label, comparison = 'max']) => ({
      value,
      label,
      comparison,
      metric: 'flow',
    })),
    series: lines.map((values) => ({ metric: 'flow', values })),
    heightPx: 100,
    y: (v) => 100 - v,
  });

  it('puts a label above its line at the right when nothing is there', () => {
    expect(
      placeLimitLabels(
        input(
          [[50, 'limit 50']],
          hours(() => 10),
        ),
      ),
    ).toEqual([{ align: 'right', at: 1, side: 'above' }]);
  });

  it('moves off a data line, to the other side or along the row', () => {
    const above = placeLimitLabels(
      input(
        [[50, 'limit 50']],
        hours(() => 60),
      ),
    );
    expect(above[0]?.side).toBe('below');
    // Just above on the right half, just below on the left half.
    const crossing = input(
      [[50, 'limit 50']],
      hours((i) => (i < 24 ? 40 : 60)),
    );
    const [place] = placeLimitLabels(crossing);
    expect(place).toEqual({ align: 'right', at: 1, side: 'below' });
  });

  it('prefers a place clear of the hatching', () => {
    // Far past the limit everywhere: the line is clear of the label, but the hatching isn't.
    expect(
      placeLimitLabels(
        input(
          [[40, 'limit 40']],
          hours(() => 95),
        ),
      )[0]?.side,
    ).toBe('below');
  });

  it('stays inside the plot', () => {
    expect(placeLimitLabels(input([[95, 'limit 95']]))[0]?.side).toBe('below');
    expect(placeLimitLabels(input([[5, 'limit 5']]))[0]?.side).toBe('above');
  });

  it('keeps two close limits’ labels off each other and off both lines', () => {
    const places = placeLimitLabels(
      input([
        [50, 'wind limit 12'],
        [62, 'gust limit 20'],
      ]),
    );
    expect(places.map((p) => p.side)).toEqual(['below', 'above']);
  });
});

describe('scaleClear', () => {
  const at = (value: number): LimitPlacementInput => ({
    limits: [{ value, label: 'limit', comparison: 'max', metric: 'flow' }],
    series: [],
    heightPx: 100,
    y: (v) => 100 - v,
  });

  it('drops a scale number that a limit line runs through', () => {
    expect(scaleClear('top', at(95), [])).toBe(false);
    expect(scaleClear('bottom', at(95), [])).toBe(true);
    expect(scaleClear('bottom', at(5), [])).toBe(false);
  });

  it('drops one under a limit label on the left', () => {
    const limit = at(80);
    expect(scaleClear('top', limit, [{ align: 'left', at: 0, side: 'above' }])).toBe(false);
    expect(scaleClear('top', limit, [{ align: 'right', at: 1, side: 'above' }])).toBe(true);
  });
});

describe('chipCovers', () => {
  it('finds a day label under the selected hour’s chip, by the plot’s width', () => {
    const chip = { text: 'Today 1 PM', at: 0.01 };
    expect(chipCovers(chip, 0, NARROWEST_PLOT)).toBe(true);
    expect(chipCovers(chip, 11 / 48, NARROWEST_PLOT)).toBe(true);
    expect(chipCovers(chip, 11 / 48, WIDE_PLOT)).toBe(false);
    expect(chipCovers(chip, 35 / 48, NARROWEST_PLOT)).toBe(false);
  });
});
