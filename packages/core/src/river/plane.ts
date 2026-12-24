import { KM_PER_DEGREE_LAT } from '../geo/geo.ts';
import type { LonLat } from '../types/river.ts';

// Lines on a flat plane in meters around one point: x grows east, y grows north. Over the few
// kilometers of a river map the flattening error is far below the source's own accuracy.

export interface XY {
  x: number;
  y: number;
}

/**
 * Projects to meters around `origin`. A degree of longitude is shorter than one of latitude
 * (three quarters at 42° N), so it is scaled; otherwise every bearing but N, E, S and W is wrong.
 */
export function toPlane(origin: { lat: number; lon: number }): (at: LonLat) => XY {
  const perLat = KM_PER_DEGREE_LAT * 1000;
  const perLon = perLat * Math.cos((origin.lat * Math.PI) / 180);
  return ([lon, lat]) => ({ x: (lon - origin.lon) * perLon, y: (lat - origin.lat) * perLat });
}

/** A bearing in degrees as 0 up to 360, clockwise from north. */
export const wrapDegrees = (degrees: number) => ((degrees % 360) + 360) % 360;

/** The compass bearing from one point to another. Null when they are the same point. */
export function bearing(from: XY, to: XY): number | null {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  return dx === 0 && dy === 0 ? null : wrapDegrees((Math.atan2(dx, dy) * 180) / Math.PI);
}

export const distance = (a: XY, b: XY) => Math.hypot(b.x - a.x, b.y - a.y);

const between = (a: XY, b: XY, share: number): XY => ({
  x: a.x + share * (b.x - a.x),
  y: a.y + share * (b.y - a.y),
});

/** How far along the line each of its points is, in meters. The last is the line's length. */
export function distancesAlong(line: readonly XY[]): number[] {
  const along: number[] = [];
  let total = 0;
  for (const [i, p] of line.entries()) {
    const before = line[i - 1];
    if (before) total += distance(before, p);
    along.push(total);
  }
  return along;
}

export const lengthOf = (line: readonly XY[]) => distancesAlong(line).at(-1) ?? 0;

/** The point `meters` along the line, held at its ends. */
export function pointAlong(line: readonly XY[], meters: number): XY {
  const first = line[0];
  if (!first) throw new Error('A line needs a point');
  let left = Math.max(0, meters);
  let before = first;
  for (const p of line.slice(1)) {
    const step = distance(before, p);
    if (left <= step) return step === 0 ? p : between(before, p, left / step);
    left -= step;
    before = p;
  }
  return before;
}

/**
 * The place on the line nearest to a point, as meters along it. `within` keeps the search to one
 * stretch, so a boat dragged around a bend doesn't jump across to the river's other side.
 */
export function nearestAlong(
  line: readonly XY[],
  to: XY,
  within: { from: number; to: number } = { from: 0, to: Number.POSITIVE_INFINITY },
): { along: number; distance: number } {
  let best = { along: Math.max(0, within.from), distance: Number.POSITIVE_INFINITY };
  let start = 0;
  for (const [i, b] of line.entries()) {
    const a = line[i - 1];
    if (!a) continue;
    const length = distance(a, b);
    const lo = Math.max(0, within.from - start);
    const hi = Math.min(length, within.to - start);
    if (length > 0 && lo <= hi) {
      const foot = ((to.x - a.x) * (b.x - a.x) + (to.y - a.y) * (b.y - a.y)) / length;
      const on = Math.max(lo, Math.min(hi, foot));
      const off = distance(between(a, b, on / length), to);
      if (off < best.distance) best = { along: start + on, distance: off };
    }
    start += length;
  }
  return best;
}

/** The part of the line between two distances along it. */
export function sliceLine(line: readonly XY[], from: number, to: number): XY[] {
  const along = distancesAlong(line);
  const inside = line.filter((_, i) => (along[i] ?? 0) > from && (along[i] ?? 0) < to);
  return [pointAlong(line, from), ...inside, pointAlong(line, to)];
}

/** Each side of some rings, closing every ring. */
export function* edges(rings: readonly (readonly XY[])[]): Generator<[XY, XY]> {
  for (const ring of rings) {
    let before = ring.at(-1);
    for (const p of ring) {
      if (before) yield [before, p];
      before = p;
    }
  }
}

/** Whether a point is inside a polygon: in its outline, and not in a hole such as an island. */
export function isInside(p: XY, rings: readonly (readonly XY[])[]): boolean {
  let inside = false;
  for (const [a, b] of edges(rings)) {
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) {
      inside = !inside;
    }
  }
  return inside;
}
