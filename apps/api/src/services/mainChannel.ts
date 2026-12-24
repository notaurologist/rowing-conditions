import {
  distance,
  isInside,
  lengthOf,
  nearestAlong,
  pointAlong,
  sliceLine,
  type XY,
} from '@rowing/core';
import { typicalWidth } from './riverWidth.ts';

// The mapped line of a river takes one side of each island, and it can be the narrow side. This
// finds where the other side is wider and takes the line down the middle of that one instead.

const CELL_M = 10;
const WIDER = 1.25; // how much wider the other side has to be, so near ties keep the mapped line
const LONGEST_DETOUR = 2; // times the length of the side it replaces
const SMALLEST_ISLAND_M = 100;
const FARTHEST_JOIN_M = 800;
const SMOOTH_CELLS = 8; // each way

type Ring = readonly XY[];
type Polygon = { rings: readonly Ring[] };

/** Water as a grid of cells, with each one's distance from the nearest bank in meters. */
interface Grid {
  columns: number;
  rows: number;
  left: number;
  bottom: number;
  toBank: Float32Array; // 0 on land
}

/** `line` with the wider side of each island in it. The same line when it already has that. */
export function mainChannel(line: readonly XY[], polygons: readonly Polygon[]): XY[] {
  const islands = polygons.flatMap(({ rings }) =>
    // A ring inside another ring of its polygon is an island.
    rings.filter((ring, i) => {
      const p = ring[0];
      if (!p || across(ring) < SMALLEST_ISLAND_M) return false;
      return rings.some((outer, j) => j !== i && isInside(p, [outer]));
    }),
  );
  const near = islands.filter((ring) => ring.some((p) => nearestAlong(line, p).distance < 500));
  const start = line[0];
  const end = line.at(-1);
  if (near.length === 0 || !start || !end) return [...line];

  const grid = gridOf(line, polygons);
  const widest = widestWay(grid, start, end);
  if (!widest) return [...line];

  const widthBeside = (way: readonly XY[], island: Ring) => {
    const { from, to } = stretchBeside(way, island);
    return typicalWidth(sliceLine(way, from, to), (to - from) / 2, polygons);
  };

  let result = [...line];
  for (const island of near) {
    const middle = middleOf(island);
    // The two ways make a loop. An island inside it is passed on different sides.
    if (!isInside(middle, [[...result, ...[...widest].reverse()]])) continue;
    const beside = stretchBeside(result, island);
    if (widthBeside(widest, island) < WIDER * widthBeside(result, island)) continue;
    const first = meeting(result, widest, beside.from, -1);
    const last = meeting(result, widest, beside.to, 1);
    if (last.other <= first.other) continue;
    const side = last.along - first.along;
    if (last.other - first.other > LONGEST_DETOUR * side) continue;
    result = [
      ...sliceLine(result, 0, first.along),
      ...sliceLine(widest, first.other, last.other),
      ...sliceLine(result, last.along, lengthOf(result)),
    ];
  }
  return result;
}

const across = (ring: Ring) => {
  const xs = ring.map((p) => p.x);
  const ys = ring.map((p) => p.y);
  return Math.hypot(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
};

// A point inside the island: halfway across it at its middle height.
function middleOf(ring: Ring): XY {
  const ys = ring.map((p) => p.y);
  const y = (Math.min(...ys) + Math.max(...ys)) / 2 + 0.01;
  const xs = crossings([ring], y);
  return { x: ((xs[0] ?? 0) + (xs[1] ?? 0)) / 2, y };
}

// The part of the line alongside an island.
function stretchBeside(line: readonly XY[], island: Ring) {
  const alongs = island.map((p) => nearestAlong(line, p).along);
  return { from: Math.min(...alongs), to: Math.max(...alongs) };
}

// Going away from an island, where the two lines come together. Joined any sooner, the line would
// cut across the river or double back.
function meeting(line: readonly XY[], other: readonly XY[], start: number, way: 1 | -1) {
  let best = { along: start, other: 0, distance: Number.POSITIVE_INFINITY };
  for (let gone = 0; gone <= FARTHEST_JOIN_M; gone += CELL_M) {
    const along = start + way * gone;
    if (along < 0 || along > lengthOf(line)) break;
    const near = nearestAlong(other, pointAlong(line, along));
    if (near.distance < best.distance) best = { along, other: near.along, distance: near.distance };
    if (near.distance < CELL_M) break;
  }
  return best;
}

/** Where a level line crosses the rings, west to east. Between the 1st and 2nd is inside, and so on. */
function crossings(rings: readonly Ring[], y: number): number[] {
  const xs: number[] = [];
  for (const ring of rings) {
    let a = ring.at(-1);
    for (const b of ring) {
      if (a && a.y > y !== b.y > y) xs.push(a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y));
      a = b;
    }
  }
  return xs.sort((a, b) => a - b);
}

function gridOf(line: readonly XY[], polygons: readonly Polygon[]): Grid {
  const margin = 1000;
  const xs = line.map((p) => p.x);
  const ys = line.map((p) => p.y);
  const left = Math.min(...xs) - margin;
  const bottom = Math.min(...ys) - margin;
  const columns = Math.ceil((Math.max(...xs) + margin - left) / CELL_M);
  const rows = Math.ceil((Math.max(...ys) + margin - bottom) / CELL_M);
  const toBank = new Float32Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    const y = bottom + (row + 0.5) * CELL_M;
    for (const { rings } of polygons) {
      const at = crossings(rings, y);
      for (let i = 0; i + 1 < at.length; i += 2) {
        const first = Math.max(0, Math.ceil(((at[i] as number) - left) / CELL_M - 0.5));
        const last = Math.min(
          columns - 1,
          Math.floor(((at[i + 1] as number) - left) / CELL_M - 0.5),
        );
        for (let c = first; c <= last; c++) toBank[row * columns + c] = Number.POSITIVE_INFINITY;
      }
    }
  }
  // Distances spread from the banks in two passes, each cell from the neighbors already done.
  const spread = (row: number, column: number, way: 1 | -1) => {
    const i = row * columns + column;
    let best = toBank[i] as number;
    if (best === 0) return;
    for (const [dr, dc, step] of [
      [0, -way, 1],
      [-way, 0, 1],
      [-way, -way, Math.SQRT2],
      [-way, way, Math.SQRT2],
    ] as const) {
      const r = row + dr;
      const c = column + dc;
      if (r < 0 || r >= rows || c < 0 || c >= columns) continue; // past the edge isn't a bank
      best = Math.min(best, (toBank[r * columns + c] as number) + step * CELL_M);
    }
    toBank[i] = best;
  };
  for (let r = 0; r < rows; r++) for (let c = 0; c < columns; c++) spread(r, c, 1);
  for (let r = rows - 1; r >= 0; r--) for (let c = columns - 1; c >= 0; c--) spread(r, c, -1);
  return { columns, rows, left, bottom, toBank };
}

const cellAt = (g: Grid, p: XY) => {
  const c = Math.floor((p.x - g.left) / CELL_M);
  const r = Math.floor((p.y - g.bottom) / CELL_M);
  return r * g.columns + c;
};

const centerOf = (g: Grid, cell: number): XY => ({
  x: g.left + ((cell % g.columns) + 0.5) * CELL_M,
  y: g.bottom + (Math.floor(cell / g.columns) + 0.5) * CELL_M,
});

// The way between two places that keeps to wide water, and to the middle of it: Dijkstra's shortest
// path, where a meter near a bank costs far more than one well clear of it.
function widestWay(g: Grid, start: XY, end: XY): XY[] | null {
  const from = cellAt(g, start);
  const to = cellAt(g, end);
  const costs = new Float64Array(g.toBank.length).fill(Number.POSITIVE_INFINITY);
  const before = new Int32Array(g.toBank.length).fill(-1);
  const queue = new Queue();
  costs[from] = 0;
  queue.add(from, 0);
  for (let next = queue.take(); next; next = queue.take()) {
    const { cell, cost } = next;
    if (cell === to) break;
    if (cost > (costs[cell] as number)) continue;
    const c = cell % g.columns;
    for (let dr = -1; dr <= 1; dr++) {
      for (let dc = -1; dc <= 1; dc++) {
        const n = cell + dr * g.columns + dc;
        if ((dr === 0 && dc === 0) || c + dc < 0 || c + dc >= g.columns) continue;
        const room = g.toBank[n];
        if (!room) continue; // land, or off the grid
        const total = cost + Math.hypot(dr, dc) * (100 / Math.min(room, 1000)) ** 1.5;
        if (total < (costs[n] as number)) {
          costs[n] = total;
          before[n] = cell;
          queue.add(n, total);
        }
      }
    }
  }
  if (before[to] === -1) return null;
  const cells = [to];
  for (let cell = before[to] as number; cell !== -1; cell = before[cell] as number)
    cells.push(cell);
  return smooth(cells.reverse().map((cell) => centerOf(g, cell)));
}

// The grid only goes eight ways, which would turn the boat's heading by up to 22 degrees.
function smooth(path: readonly XY[]): XY[] {
  let line = [...path];
  for (let pass = 0; pass < 3; pass++) {
    line = line.map((_, i) => {
      const reach = Math.min(SMOOTH_CELLS, i, line.length - 1 - i);
      const near = line.slice(i - reach, i + reach + 1);
      const sum = near.reduce((a, b) => ({ x: a.x + b.x, y: a.y + b.y }), { x: 0, y: 0 });
      return { x: sum.x / near.length, y: sum.y / near.length };
    });
  }
  return line.filter(
    (p, i) =>
      i === 0 ||
      i === line.length - 1 ||
      i % 3 === 0 ||
      distance(p, line[i - 1] as XY) > 3 * CELL_M,
  );
}

/** A priority queue (binary heap), cheapest first. */
class Queue {
  private readonly heap: { cell: number; cost: number }[] = [];

  add(cell: number, cost: number) {
    const { heap } = this;
    let i = heap.length;
    const item = { cell, cost };
    while (i > 0) {
      const parent = (i - 1) >> 1;
      const above = heap[parent];
      if (!above || above.cost <= cost) break;
      heap[i] = above;
      i = parent;
    }
    heap[i] = item;
  }

  take() {
    const { heap } = this;
    const top = heap[0];
    const last = heap.pop();
    if (!top || !last || heap.length === 0) return top;
    let i = 0;
    for (;;) {
      let child = 2 * i + 1;
      const right = heap[child + 1];
      if (right && right.cost < (heap[child]?.cost ?? 0)) child++;
      const below = heap[child];
      if (!below || below.cost >= last.cost) break;
      heap[i] = below;
      i = child;
    }
    heap[i] = last;
    return top;
  }
}
