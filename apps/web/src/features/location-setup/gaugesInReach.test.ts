import type { NearbyGauge } from '@rowing/core';
import { describe, expect, it } from 'vitest';
import { gaugesInReach } from './gaugesInReach.ts';

const gauge = (id: string, distanceKm: number): NearbyGauge => ({
  ref: `usgs:${id}`,
  source: 'usgs',
  name: id,
  lat: 42,
  lon: -72,
  metrics: ['flow'],
  distanceKm,
});

const ids = (gauges: NearbyGauge[]) => gauges.map((g) => g.name);

describe('gaugesInReach', () => {
  it('adds farther gauges to the nearby ones, each once, nearest first', () => {
    const nearby = [gauge('a', 4), gauge('b', 20)];
    const farther = [gauge('c', 27), gauge('a', 4), gauge('b', 20)];
    expect(ids(gaugesInReach(nearby, farther))).toEqual(['a', 'b', 'c']);
  });

  it('keeps nearby gauges that the wider search left out', () => {
    expect(ids(gaugesInReach([gauge('a', 4), gauge('b', 20)], [gauge('c', 12)]))).toEqual([
      'a',
      'c',
      'b',
    ]);
  });
});
