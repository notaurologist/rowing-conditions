import {
  distance,
  edges,
  isInside,
  type LonLat,
  lengthOf,
  nearestAlong,
  pointAlong,
  RIVER_REACH_M,
  RiverShape,
  sliceLine,
  toPlane,
  type XY,
} from '@rowing/core';
import { z } from 'zod';
import type { SourceResult } from '../adapters/http.ts';
import type { MappedWater, RiverMapSource } from '../adapters/types.ts';
import { cacheTtlMs, type SourceCache } from './sourceCache.ts';

// Finds the river or lake at a saved location and a line along it for a boat, starting from the
// location itself: its gauge can be miles away, or it can have none.

const FARTHEST_M = 1000; // a location this far from the line isn't on that river
const SHORTEST_M = 1000; // less water than this along the line is no use for rowing
const NARROWEST_M = 15; // narrower water, or an outline drawn that way, has no room for a boat
const WIDEST_LAKE_M = 1000; // across a wider lake, the mapped line isn't a way anyone rows
const STEP_M = 10;
const REACH_M = RIVER_REACH_M + 100; // past the edge of the widest view, so cut edges don't show
const FETCH_RADIUS_KM = (FARTHEST_M + REACH_M) / 1000;

// Payloads can't be a bare null in the cache, so the shape is wrapped.
const Stored = z.object({ river: RiverShape.nullable() });

export function createRiverShapes(deps: { source: RiverMapSource; cache: SourceCache }) {
  return async (at: { lat: number; lon: number }): Promise<SourceResult<RiverShape | null>> => {
    const result = await deps.cache.get(
      `3dhp:river:${at.lat.toFixed(4)},${at.lon.toFixed(4)}`,
      cacheTtlMs.riverShape,
      Stored,
      async () => {
        const water = await deps.source.getWater(at.lat, at.lon, FETCH_RADIUS_KM);
        return water.ok ? { ok: true, data: { river: riverShape(water.data, at) } } : water;
      },
    );
    return result.status === 'error'
      ? { ok: false, error: result.error }
      : { ok: true, data: result.data.river };
  };
}

interface Polygon {
  kind: 'river' | 'lake';
  name: string | null;
  rings: XY[][];
  box: Box;
}

interface Box {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

interface Candidate {
  name: string | null;
  line: XY[]; // on water for its whole length
  widthM: number;
  away: number; // meters from the location
}

/** The river or lake at a location, or null when none is mapped well enough for a boat to follow. */
export function riverShape(
  water: MappedWater,
  at: { lat: number; lon: number },
): RiverShape | null {
  const project = toPlane(at);
  const reach = FARTHEST_M + REACH_M;
  const around: Box = { minX: -reach, minY: -reach, maxX: reach, maxY: reach };
  const polygons: Polygon[] = water.waters.flatMap(({ kind, name, rings }) => {
    const cut = clip(
      rings.map((r) => r.map(project)),
      around,
    );
    return cut.length > 0 ? [{ kind, name, rings: cut, box: boxOf(cut.flat()) }] : [];
  });

  const here = { x: 0, y: 0 };
  let best: Candidate | null = null;
  const lines = rivers(water, project);
  for (const river of lines) {
    for (const line of stretchesOnWater(river.line, polygons)) {
      if (lengthOf(line) < SHORTEST_M) continue;
      const near = nearestAlong(line, here);
      if (near.distance > FARTHEST_M) continue;
      const widthM = typicalWidth(line, near.along, polygons);
      if (widthM < NARROWEST_M) continue;
      // Compared in widths of the river, so a boathouse at the mouth of a creek gets the river: it
      // is one or two creek widths from the creek but well within a width of the river.
      const candidate = { name: river.name, line, widthM, away: near.distance };
      if (!best || candidate.away / widthM < best.away / best.widthM) best = candidate;
    }
  }
  if (!best) return null;

  // Cut to what the widest view can show around the river's nearest point.
  const nearest = nearestAlong(best.line, here).along;
  const center = pointAlong(best.line, nearest);
  const middle = polygonAt(center, polygons);
  if (middle?.kind === 'lake' && best.widthM > WIDEST_LAKE_M) return null;
  const line = intoTheNext(best.line, lines, polygons);
  const square = (half: number): Box => ({
    minX: center.x - half,
    minY: center.y - half,
    maxX: center.x + half,
    maxY: center.y + half,
  });
  const frame = square(REACH_M);
  const { from, to } = stretchIn(line, nearest, square(REACH_M - STEP_M));
  const back = fromPlane(at);
  return {
    kind: middle?.kind ?? 'river',
    // A line through a lake carries the name of the stream it belongs to, so the lake's is used.
    name: middle?.kind === 'lake' ? middle.name : best.name,
    widthM: Math.round(best.widthM),
    water: polygons.flatMap((p) => {
      const rings = clip(p.rings, frame);
      return rings.length > 0 ? [rings.map((r) => r.map(back))] : [];
    }),
    line: sliceLine(line, from, to).map(back),
  };
}

// Each river's lines joined into one or more, downstream.
function rivers(water: MappedWater, project: (at: LonLat) => XY) {
  const byRiver = Map.groupBy(water.flowlines, (f) => f.river);
  return [...byRiver.values()].flatMap((lines) => {
    const joined: { name: string | null; line: XY[] }[] = [];
    for (const f of [...lines].sort((a, b) => b.order - a.order)) {
      const points = f.points.map(project);
      const last = joined.at(-1);
      const end = last?.line.at(-1);
      const start = points[0];
      if (last && end && start && distance(end, start) < STEP_M / 2) {
        last.line.push(...points.slice(1));
        last.name ??= f.name;
      } else joined.push({ name: f.name, line: points });
    }
    return joined;
  });
}

// Where a stream ends in another river's line, it goes on down that river, as a boat can. Otherwise
// it would stop dead at the meeting, as in a lake made by damming two streams.
function intoTheNext(
  line: XY[],
  others: readonly { line: XY[] }[],
  polygons: readonly Polygon[],
): XY[] {
  const end = line.at(-1);
  if (!end) return line;
  for (const other of others) {
    const met = nearestAlong(other.line, end);
    const length = lengthOf(other.line);
    if (met.distance > STEP_M || length - met.along < STEP_M) continue;
    const [first] = stretchesOnWater(sliceLine(other.line, met.along, length), polygons);
    const start = first?.[0];
    if (first && start && distance(start, end) <= 3 * STEP_M) return [...line, ...first];
  }
  return line;
}

// The stretches of a line that are on water. Neighboring areas share an edge, and simplifying each
// by itself can leave a sliver between them, so a single step off water doesn't end a stretch.
function stretchesOnWater(line: readonly XY[], polygons: readonly Polygon[]): XY[][] {
  const steps = Math.floor(lengthOf(line) / STEP_M);
  const wet = Array.from({ length: steps + 1 }, (_, i) =>
    Boolean(polygonAt(pointAlong(line, i * STEP_M), polygons)),
  );
  const stretches: XY[][] = [];
  let from: number | null = null;
  for (let i = 0; i <= steps + 1; i++) {
    const on = wet[i] || (wet[i - 1] && wet[i + 1]);
    if (on && from === null) from = i;
    if (!on && from !== null) {
      // A step short of a bank, so rounding never leaves the end on land.
      const start = from === 0 ? 0 : from + 1;
      const end = i > steps ? steps : i - 2;
      if (end > start) stretches.push(sliceLine(line, start * STEP_M, end * STEP_M));
      from = null;
    }
  }
  return stretches;
}

const SAMPLES = 15;

const WIDTH_OVER_M = 1000; // each way: a lake's line can go on into a narrow stream

// Bank to bank across the line near a place on it, islands counted as banks: the middle of several
// measurements.
function typicalWidth(line: readonly XY[], near: number, polygons: readonly Polygon[]): number {
  const start = Math.max(0, near - WIDTH_OVER_M);
  const length = Math.min(lengthOf(line), near + WIDTH_OVER_M) - start;
  const widths = Array.from({ length: SAMPLES }, (_, i) => {
    const along = start + ((i + 0.5) / SAMPLES) * length;
    const at = pointAlong(line, along);
    const a = pointAlong(line, along - STEP_M);
    const b = pointAlong(line, along + STEP_M);
    const size = distance(a, b) || 1;
    const across = { x: -(b.y - a.y) / size, y: (b.x - a.x) / size };
    const rings = polygonAt(at, polygons)?.rings ?? [];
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

const inBox = (p: XY, b: Box) => p.x >= b.minX && p.x <= b.maxX && p.y >= b.minY && p.y <= b.maxY;

const polygonAt = (p: XY, polygons: readonly Polygon[]) =>
  polygons.find((polygon) => inBox(p, polygon.box) && isInside(p, polygon.rings));

function boxOf(points: readonly XY[]): Box {
  const box = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
  for (const p of points) {
    box.minX = Math.min(box.minX, p.x);
    box.minY = Math.min(box.minY, p.y);
    box.maxX = Math.max(box.maxX, p.x);
    box.maxY = Math.max(box.maxY, p.y);
  }
  return box;
}

// The stretch around a place on the line that stays in the frame.
function stretchIn(line: readonly XY[], start: number, frame: Box) {
  const length = lengthOf(line);
  let from = start;
  while (from > 0 && inBox(pointAlong(line, from - STEP_M), frame)) from -= STEP_M;
  let to = start;
  while (to < length && inBox(pointAlong(line, to + STEP_M), frame)) to += STEP_M;
  return { from: Math.max(0, from), to: Math.min(length, to) };
}

// Cuts rings to a box, one side at a time (Sutherland and Hodgman). Rings outside it are dropped.
function clip(rings: readonly (readonly XY[])[], box: Box): XY[][] {
  const sides: { inside: (p: XY) => boolean; cross: (a: XY, b: XY) => XY }[] = [
    { inside: (p) => p.x >= box.minX, cross: (a, b) => atX(a, b, box.minX) },
    { inside: (p) => p.x <= box.maxX, cross: (a, b) => atX(a, b, box.maxX) },
    { inside: (p) => p.y >= box.minY, cross: (a, b) => atY(a, b, box.minY) },
    { inside: (p) => p.y <= box.maxY, cross: (a, b) => atY(a, b, box.maxY) },
  ];
  return rings.flatMap((ring) => {
    let kept: XY[] = [...ring];
    for (const { inside, cross } of sides) {
      const next: XY[] = [];
      let before = kept.at(-1);
      for (const p of kept) {
        if (before && inside(p) !== inside(before)) next.push(cross(before, p));
        if (inside(p)) next.push(p);
        before = p;
      }
      kept = next;
    }
    return kept.length > 2 ? [kept] : [];
  });
}

const atX = (a: XY, b: XY, x: number): XY => ({
  x,
  y: a.y + ((x - a.x) / (b.x - a.x)) * (b.y - a.y),
});
const atY = (a: XY, b: XY, y: number): XY => ({
  x: a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x),
  y,
});

// The reverse of toPlane, rounded to about 1 m.
function fromPlane(at: { lat: number; lon: number }): (p: XY) => LonLat {
  const unit = toPlane(at)([at.lon + 1, at.lat + 1]);
  const round = (v: number) => Math.round(v * 1e5) / 1e5;
  return (p) => [round(at.lon + p.x / unit.x), round(at.lat + p.y / unit.y)];
}
