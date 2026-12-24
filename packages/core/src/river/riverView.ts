import type { LonLat, RiverShape } from '../types/river.ts';
import { distancesAlong, nearestAlong, pointAlong, sliceLine, toPlane, type XY } from './plane.ts';

// What a river map shows: a stretch of the river around a saved location, north up.

export interface RiverView {
  /** Meters covered, centered on the river at the location. */
  width: number;
  height: number;
  water: XY[][][]; // meters from the center: x east, y north
  line: XY[]; // the part the boat can use, downstream
  start: number; // meters along the line: the place nearest the location
  location: XY;
}

// A narrow river is shown closer, so the boat still fits on it.
const NARROWEST_VIEW_M = 1500;
const WIDEST_VIEW_M = 4000;
const RIVER_WIDTHS_ACROSS = 20;
/** Half the widest view: how far around the river's nearest point a shape has to reach. */
export const RIVER_REACH_M = WIDEST_VIEW_M / 2;
const EDGE = 0.09; // the boat stays this share of the width inside the frame, so it is never cut

export function riverView(
  shape: RiverShape,
  location: { lat: number; lon: number },
  aspect: number, // width over height
): RiverView {
  const near = toPlane(location);
  const whole = shape.line.map(near);
  const center = pointAlong(whole, nearestAlong(whole, { x: 0, y: 0 }).along);
  const place = (at: LonLat): XY => {
    const p = near(at);
    return { x: p.x - center.x, y: p.y - center.y };
  };
  const width = Math.min(
    WIDEST_VIEW_M,
    Math.max(NARROWEST_VIEW_M, shape.widthM * RIVER_WIDTHS_ACROSS),
  );
  const height = width / aspect;
  const line = shape.line.map(place);
  const start = nearestAlong(line, { x: 0, y: 0 }).along;
  const inset = width * EDGE;
  const { from, to } = stretchInside(line, start, width / 2 - inset, height / 2 - inset);
  return {
    width,
    height,
    water: shape.water.map((polygon) => polygon.map((ring) => ring.map(place))),
    line: sliceLine(line, from, to),
    start: start - from,
    location: { x: -center.x, y: -center.y },
  };
}

const STEP_M = 5;

// The stretch around `start` that stays inside the frame. A river that leaves it and comes back
// counts only up to where it leaves, so the boat never disappears partway.
function stretchInside(line: readonly XY[], start: number, halfWidth: number, halfHeight: number) {
  const length = distancesAlong(line).at(-1) ?? 0;
  const inside = (along: number) => {
    const p = pointAlong(line, along);
    return Math.abs(p.x) <= halfWidth && Math.abs(p.y) <= halfHeight;
  };
  let from = start;
  while (from > 0 && inside(Math.max(0, from - STEP_M))) from = Math.max(0, from - STEP_M);
  let to = start;
  while (to < length && inside(Math.min(length, to + STEP_M))) to = Math.min(length, to + STEP_M);
  return { from, to };
}
