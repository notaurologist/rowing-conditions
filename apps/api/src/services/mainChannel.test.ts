import { boatHeading, distance, isInside, lengthOf, pointAlong, type XY } from '@rowing/core';
import { describe, expect, it } from 'vitest';
import { mainChannel } from './mainChannel.ts';

const box = (west: number, south: number, east: number, north: number): XY[] => [
  { x: west, y: south },
  { x: west, y: north },
  { x: east, y: north },
  { x: east, y: south },
];
// A river 400 m wide running south, with an island 800 m long. The mapped line keeps to the west.
const banks = box(-200, -2100, 200, 2100);
const line: XY[] = [
  { x: 0, y: 2000 },
  { x: 0, y: 700 },
  { x: -150, y: 450 },
  { x: -150, y: -450 },
  { x: 0, y: -700 },
  { x: 0, y: -2000 },
];
const islandFrom = (west: number, east: number): XY[] => [
  { x: (west + east) / 2, y: 400 },
  { x: east, y: 300 },
  { x: east, y: -300 },
  { x: (west + east) / 2, y: -400 },
  { x: west, y: -300 },
  { x: west, y: 300 },
];
const every = (l: readonly XY[], step: number) =>
  Array.from({ length: Math.floor(lengthOf(l) / step) }, (_, i) => pointAlong(l, i * step));

describe('mainChannel', () => {
  const island = islandFrom(-100, -20); // 100 m of water to the west, 220 m to the east

  it('takes the wider side of an island, near its middle', () => {
    const result = mainChannel(line, [{ rings: [banks, island] }]);
    const beside = every(result, 10).filter((p) => Math.abs(p.y) < 250);
    expect(beside.length).toBeGreaterThan(40);
    for (const p of beside) expect(Math.abs(p.x - 90)).toBeLessThan(35);
  });

  it('stays in the water, keeps both ends, and never doubles back or turns sharply', () => {
    const result = mainChannel(line, [{ rings: [banks, island] }]);
    expect(result[0]).toEqual(line[0]);
    expect(result.at(-1)).toEqual(line.at(-1));
    expect(every(result, 5).every((p) => isInside(p, [banks, island]))).toBe(true);
    for (let m = 0; m <= lengthOf(result); m += 20) {
      const heading = boatHeading(result, m, 'downriver'); // 180 is due south
      expect(Math.abs(heading - 180)).toBeLessThan(60);
    }
  });

  it('keeps the mapped line when it already has the wider side, or the two are much the same', () => {
    expect(mainChannel(line, [{ rings: [banks, islandFrom(-20, 100)] }])).toEqual(line);
    expect(mainChannel(line, [{ rings: [banks, islandFrom(-85, 65)] }])).toEqual(line); // 115 m and 135 m
  });

  it('keeps the mapped line with no island, or only a small one', () => {
    expect(mainChannel(line, [{ rings: [banks] }])).toEqual(line);
    expect(mainChannel(line, [{ rings: [banks, box(-60, -30, -20, 30)] }])).toEqual(line);
  });

  it('does not take a wide way round that is far longer', () => {
    // The west side is 900 m past the island. The other way goes 2 km out to the east and back.
    const outer = [
      { x: -200, y: 2000 },
      { x: 2400, y: 2000 },
      { x: 2400, y: -2000 },
      { x: -200, y: -2000 },
    ];
    const wide = box(-100, -1500, 1900, 1500);
    const west = [
      { x: -150, y: 1900 },
      { x: -150, y: -1900 },
    ];
    const result = mainChannel(west, [{ rings: [outer, wide] }]);
    expect(lengthOf(result)).toBeLessThan(2.2 * lengthOf(west));
    expect(distance(result[0] as XY, west[0] as XY)).toBe(0);
  });
});
