import { describe, expect, it } from 'vitest';
import type { LonLat, RiverShape } from '../types/river.ts';
import { lengthOf, pointAlong } from './plane.ts';
import { riverView } from './riverView.ts';

const at = { lat: 45, lon: -90 };
const M = 1 / 111_195; // degrees of latitude in a meter
const place = (east: number, north: number): LonLat => [
  at.lon + (east * M) / Math.cos((45 * Math.PI) / 180),
  at.lat + north * M,
];
const shape = (line: LonLat[], widthM = 100): RiverShape => ({
  kind: 'river',
  name: null,
  widthM,
  water: [[[place(-50, -3000), place(50, -3000), place(50, 3000), place(-50, 3000)]]],
  line,
});
// 300 m east of the location, running south.
const south = [place(300, 3000), place(300, -3000)];

describe('riverView', () => {
  it('centers on the river beside the location, and starts the boat there', () => {
    const view = riverView(shape(south), at, 1.5);
    expect(view.location.x).toBeCloseTo(-300, 0);
    expect(view.location.y).toBeCloseTo(0, 0);
    const boat = pointAlong(view.line, view.start);
    expect(boat.x).toBeCloseTo(0, 0);
    expect(boat.y).toBeCloseTo(0, 0);
  });

  it('is closer for a narrow river than for a wide one, within bounds', () => {
    const across = (widthM: number) => riverView(shape(south, widthM), at, 1.5).width;
    expect([20, 100, 900].map(across)).toEqual([1500, 2000, 4000]);
    expect(riverView(shape(south), at, 1.5).height).toBeCloseTo(2000 / 1.5, 9);
  });

  it('keeps the boat inside the frame, and the line running downstream', () => {
    const view = riverView(shape(south), at, 1.5);
    for (const p of view.line) expect(Math.abs(p.y)).toBeLessThan(view.height / 2);
    expect(lengthOf(view.line)).toBeGreaterThan(view.height * 0.6);
    expect(view.line[0]?.y).toBeGreaterThan(view.line.at(-1)?.y ?? 0);
  });

  it('ends the boat’s range where the river leaves the frame, though it comes back', () => {
    const loop = [place(300, 0), place(300, 1500), place(600, 1500), place(600, 0)];
    const view = riverView(shape(loop), at, 1.5);
    for (const p of view.line) expect(p.x).toBeCloseTo(0, 0);
  });
});
