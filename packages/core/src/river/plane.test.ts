import { describe, expect, it } from 'vitest';
import { distanceKm } from '../geo/geo.ts';
import type { LonLat } from '../types/river.ts';
import {
  bearing,
  distancesAlong,
  isInside,
  lengthOf,
  nearestAlong,
  pointAlong,
  sliceLine,
  toPlane,
  wrapDegrees,
  type XY,
} from './plane.ts';

const xy = (x: number, y: number): XY => ({ x, y });

describe('toPlane', () => {
  it('scales longitude, so distances match the globe', () => {
    for (const lat of [0, 27, 42, 61, -34]) {
      const to: LonLat = [-72.02, lat + 0.01];
      const p = toPlane({ lat, lon: -72 })(to);
      expect(Math.hypot(p.x, p.y) / 1000).toBeCloseTo(distanceKm(lat, -72, to[1], to[0]), 2);
    }
  });

  it('gives true bearings away from the equator', () => {
    // At 60° N a degree of longitude is half as long as one of latitude.
    const p = toPlane({ lat: 60, lon: 10 })([10.02, 60.01]);
    expect(bearing(xy(0, 0), p)).toBeCloseTo(45, 1); // without scaling it would read 63
  });
});

describe('bearing', () => {
  it.each([
    [0, 1, 0],
    [1, 1, 45],
    [1, 0, 90],
    [0, -1, 180],
    [-1, 0, 270],
    [-1, 1, 315],
  ])('to %d east, %d north is %d°', (x, y, expected) => {
    expect(bearing(xy(0, 0), xy(x, y))).toBeCloseTo(expected, 9);
  });

  it('is null between a point and itself', () => {
    expect(bearing(xy(3, 4), xy(3, 4))).toBeNull();
  });
});

it('wraps degrees past either end', () => {
  expect([-90, 0, 360, 450, -720].map(wrapDegrees)).toEqual([270, 0, 0, 90, 0]);
});

describe('along a line', () => {
  const bend = [xy(0, 0), xy(0, 100), xy(50, 100)];

  it('measures it', () => {
    expect(distancesAlong(bend)).toEqual([0, 100, 150]);
    expect(lengthOf(bend)).toBe(150);
    expect(lengthOf([])).toBe(0);
  });

  it('finds a point on it, held at its ends', () => {
    expect(pointAlong(bend, 40)).toEqual(xy(0, 40));
    expect(pointAlong(bend, 100)).toEqual(xy(0, 100));
    expect(pointAlong(bend, 125)).toEqual(xy(25, 100));
    expect(pointAlong(bend, -5)).toEqual(xy(0, 0));
    expect(pointAlong(bend, Number.POSITIVE_INFINITY)).toEqual(xy(50, 100));
  });

  it('copes with a repeated point', () => {
    expect(pointAlong([xy(0, 0), xy(0, 0), xy(0, 10)], 0)).toEqual(xy(0, 0));
    expect(nearestAlong([xy(0, 0), xy(0, 0), xy(0, 10)], xy(3, 4))).toEqual({
      along: 4,
      distance: 3,
    });
  });

  it('finds the nearest place on it', () => {
    expect(nearestAlong(bend, xy(-20, 60))).toEqual({ along: 60, distance: 20 });
    expect(nearestAlong(bend, xy(90, 130))).toEqual({ along: 150, distance: 50 });
  });

  it('stays on its own side of a hairpin when told how far it may look', () => {
    const hairpin = [xy(0, 0), xy(0, 500), xy(40, 500), xy(40, 0)];
    const pointer = xy(30, 100);
    expect(nearestAlong(hairpin, pointer).along).toBe(940);
    expect(nearestAlong(hairpin, pointer, { from: 0, to: 300 })).toEqual({
      along: 100,
      distance: 30,
    });
  });

  it('cuts out a part of it', () => {
    expect(sliceLine(bend, 50, 125)).toEqual([xy(0, 50), xy(0, 100), xy(25, 100)]);
    expect(sliceLine(bend, 0, 150)).toEqual(bend);
  });
});

describe('isInside', () => {
  const square = (from: number, to: number) => [
    xy(from, from),
    xy(from, to),
    xy(to, to),
    xy(to, from),
  ];

  it('is inside the outline but not in a hole, whether or not the rings repeat a point', () => {
    const island = square(40, 60);
    for (const rings of [
      [square(0, 100), island],
      [
        [...square(0, 100), xy(0, 0)],
        [...island, xy(40, 40)],
      ],
    ]) {
      expect(isInside(xy(10, 50), rings)).toBe(true);
      expect(isInside(xy(50, 50), rings)).toBe(false);
      expect(isInside(xy(101, 50), rings)).toBe(false);
    }
  });
});
