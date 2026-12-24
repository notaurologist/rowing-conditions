import { distance, edges, isInside, lengthOf, pointAlong, type XY } from '@rowing/core';

const SAMPLES = 15;
const AHEAD_M = 10; // for the line's direction at a place

const WIDTH_OVER_M = 1000; // each way: a lake's line can go on into a narrow stream

// Bank to bank across the line near a place on it, islands counted as banks: the middle of several
// measurements.
export function typicalWidth(
  line: readonly XY[],
  near: number,
  polygons: readonly { rings: readonly (readonly XY[])[] }[],
): number {
  const start = Math.max(0, near - WIDTH_OVER_M);
  const length = Math.min(lengthOf(line), near + WIDTH_OVER_M) - start;
  const widths = Array.from({ length: SAMPLES }, (_, i) => {
    const along = start + ((i + 0.5) / SAMPLES) * length;
    const at = pointAlong(line, along);
    const a = pointAlong(line, along - AHEAD_M);
    const b = pointAlong(line, along + AHEAD_M);
    const size = distance(a, b) || 1;
    const across = { x: -(b.y - a.y) / size, y: (b.x - a.x) / size };
    const rings = polygons.find((p) => isInside(at, p.rings))?.rings ?? [];
    return toBank(at, across, rings) + toBank(at, { x: -across.x, y: -across.y }, rings);
  }).sort((a, b) => a - b);
  return widths[Math.floor(SAMPLES / 2)] ?? 0;
}

function toBank(from: XY, way: XY, rings: readonly (readonly XY[])[]): number {
  let nearest = Number.POSITIVE_INFINITY;
  for (const [a, b] of edges(rings)) {
    const ex = b.x - a.x;
    const ey = b.y - a.y;
    const cross = way.x * ey - way.y * ex;
    if (cross === 0) continue;
    const t = ((a.x - from.x) * ey - (a.y - from.y) * ex) / cross;
    const u = ((a.x - from.x) * way.y - (a.y - from.y) * way.x) / cross;
    if (t >= 0 && u >= 0 && u <= 1 && t < nearest) nearest = t;
  }
  return Number.isFinite(nearest) ? nearest : 0;
}
