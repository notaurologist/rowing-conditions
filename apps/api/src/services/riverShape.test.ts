import { type LonLat, lengthOf, pointAlong, RiverShape, toPlane } from '@rowing/core';
import { describe, expect, it, vi } from 'vitest';
import { fixture, routedFetch } from '../../test/fixtures.ts';
import { createThreeDhpAdapter } from '../adapters/threedhp/threedhp.ts';
import type { MappedWater } from '../adapters/types.ts';
import { createRiverShapes, riverShape } from './riverShape.ts';
import { cacheTtlMs, type SourceCache } from './sourceCache.ts';

const here = { lat: 45, lon: -90 };
const M = 1 / 111_195;
const place = (east: number, north: number): LonLat => [
  here.lon + (east * M) / Math.cos((45 * Math.PI) / 180),
  here.lat + north * M,
];
const box = (west: number, south: number, east: number, north: number): LonLat[] => [
  place(west, south),
  place(west, north),
  place(east, north),
  place(east, south),
  place(west, south),
];
const water = (id: string, rings: LonLat[][], kind: 'river' | 'lake' = 'river', name?: string) => ({
  id,
  kind,
  name: name ?? null,
  rings,
});
const flowline = (river: number, order: number, points: LonLat[], name: string | null = null) => ({
  river,
  order,
  name,
  waterId: null,
  points,
});
// A river 200 m wide running south, its middle 150 m east of the location, in two pieces that are
// not in order.
const river: MappedWater = {
  flowlines: [
    flowline(1, 10, [place(150, 0), place(150, -4000)], 'Test River'),
    flowline(1, 20, [place(150, 4000), place(150, 0)], 'Test River'),
  ],
  waters: [water('A', [box(50, -4000, 250, 4000)])],
};

// Checked apart from the code under test: is a point in the water, every few meters of the line?
function pointsOffWater(shape: RiverShape, at = here) {
  const project = toPlane(at);
  const line = shape.line.map(project);
  const polygons = shape.water.map((p) => p.map((r) => r.map(project)));
  let off = 0;
  for (let m = 0; m <= lengthOf(line); m += 3) {
    const { x, y } = pointAlong(line, m);
    const wet = polygons.some((rings) => {
      let crossings = 0;
      for (const ring of rings) {
        for (const [i, a] of ring.entries()) {
          const b = ring[(i + 1) % ring.length] ?? a;
          if (a.y > y !== b.y > y && a.x + ((y - a.y) * (b.x - a.x)) / (b.y - a.y) > x) crossings++;
        }
      }
      return crossings % 2 === 1;
    });
    if (!wet) off++;
  }
  return off;
}

describe('riverShape', () => {
  it('joins the river’s pieces downstream and measures its width', () => {
    const shape = riverShape(river, here);
    expect(shape).toMatchObject({ kind: 'river', name: 'Test River', widthM: 200 });
    const lats = shape?.line.map(([, lat]) => lat) ?? [];
    expect(lats).toEqual([...lats].sort((a, b) => b - a));
    expect(RiverShape.safeParse(shape).success).toBe(true);
  });

  it('is null with no water, no line, water too far away, too short or too narrow', () => {
    const with_ = (change: Partial<MappedWater>) => riverShape({ ...river, ...change }, here);
    expect(with_({ waters: [] })).toBeNull();
    expect(with_({ flowlines: [] })).toBeNull();
    expect(riverShape(river, { lat: here.lat, lon: here.lon - 0.02 })).toBeNull(); // 1.7 km off
    expect(with_({ waters: [water('A', [box(50, -400, 250, 400)])] })).toBeNull();
    expect(with_({ waters: [water('A', [box(145, -4000, 155, 4000)])] })).toBeNull();
  });

  it('never lets the line cross an island', () => {
    const island = box(100, -900, 200, -700); // across the middle of the river
    const shape = riverShape(
      { ...river, waters: [water('A', [...(river.waters[0]?.rings ?? []), island])] },
      here,
    );
    expect(shape && pointsOffWater(shape)).toBe(0);
    expect(shape?.water[0]).toHaveLength(2);
    expect(Math.min(...(shape?.line ?? []).map(([, lat]) => lat))).toBeGreaterThan(
      place(0, -700)[1] - 1e-5,
    );
  });

  it('goes on across the seam between two mapped areas', () => {
    const shape = riverShape(
      {
        ...river,
        waters: [
          water('A', [box(50, 3, 250, 4000)]), // a 3 m sliver between them
          water('B', [box(50, -4000, 250, 0)]),
        ],
      },
      here,
    );
    expect(Math.min(...(shape?.line ?? []).map(([, lat]) => lat))).toBeLessThan(place(0, -1500)[1]);
  });

  it('picks the river over a creek whose mouth is closer', () => {
    const creek = flowline(2, 30, [place(-2000, 20), place(50, 20)], 'Test Creek');
    const shape = riverShape(
      {
        flowlines: [creek, ...river.flowlines],
        waters: [...river.waters, water('C', [box(-2000, 10, 50, 30)])],
      },
      here,
    );
    expect(shape?.name).toBe('Test River');
  });

  it('goes on down the river a stream flows into', () => {
    // An arm of a dammed lake: its own line ends where it meets the other stream's.
    const arm = flowline(2, 30, [place(-1800, 0), place(150, 0)], 'Arm Brook');
    const shape = riverShape(
      {
        flowlines: [arm, ...river.flowlines],
        waters: [water('L', [box(-1800, -100, 60, 100)], 'lake', 'Test Lake'), ...river.waters],
      },
      { lat: here.lat, lon: place(-900, 0)[0] },
    );
    expect(shape).toMatchObject({ kind: 'lake', name: 'Test Lake' });
    expect(Math.min(...(shape?.line ?? []).map(([, lat]) => lat))).toBeLessThan(place(0, -900)[1]);
  });

  it('is null on a wide lake, where the mapped line isn’t a way anyone rows', () => {
    const lake = (halfWidth: number) => [
      water('L', [box(150 - halfWidth, -4000, 150 + halfWidth, 4000)], 'lake'),
    ];
    expect(riverShape({ ...river, waters: lake(300) }, here)?.kind).toBe('lake');
    expect(riverShape({ ...river, waters: lake(800) }, here)).toBeNull();
  });
});

const recorded = (name: string) =>
  createThreeDhpAdapter({
    fetch: routedFetch([
      { path: '/50/query', respond: fixture(`3dhp/flowlines-${name}`) },
      { path: '/60/query', respond: fixture(`3dhp/waterbodies-${name}`) },
    ]),
  });

describe('recorded places', () => {
  it.each([
    ['oklahoma-river', { lat: 35.454, lon: -97.5 }, 'river', 'North Canadian River'],
    ['quinsigamond', { lat: 42.275, lon: -71.756 }, 'lake', 'Lake Quinsigamond'],
  ])('%s: the line stays on the water', async (name, at, kind, label) => {
    const result = await recorded(name).getWater(at.lat, at.lon, 3.1);
    const shape = result.ok ? riverShape(result.data, at) : null;
    expect(shape).toMatchObject({ kind, name: label });
    expect(shape && pointsOffWater(shape, at)).toBe(0);
  });
});

describe('createRiverShapes', () => {
  const caching = () => {
    const get = vi.fn(async (_key, _ttl, _schema, fetch) => {
      const r = await fetch();
      return r.ok
        ? { status: 'ok', data: r.data, fetchedAt: '', cached: false }
        : { status: 'error', error: r.error };
    });
    return { get } as unknown as SourceCache & { get: typeof get };
  };

  it('stores the shape by place, for months', async () => {
    const cache = caching();
    const getWater = vi.fn(async () => ({ ok: true as const, data: river }));
    const result = await createRiverShapes({ source: { getWater }, cache })(here);
    expect(result).toMatchObject({ ok: true, data: { name: 'Test River' } });
    expect(cache.get.mock.calls[0]?.slice(0, 2)).toEqual([
      '3dhp:river2:45.0000,-90.0000',
      cacheTtlMs.riverShape,
    ]);
  });

  it('stores that there is no river, but not a failure', async () => {
    const empty = { ok: true as const, data: { flowlines: [], waters: [] } };
    const none = createRiverShapes({ source: { getWater: async () => empty }, cache: caching() });
    expect(await none(here)).toEqual({ ok: true, data: null });
    const error = { source: '3dhp' as const, kind: 'timeout' as const, message: 'timed out' };
    const failing = createRiverShapes({
      source: { getWater: async () => ({ ok: false, error }) },
      cache: caching(),
    });
    expect(await failing(here)).toEqual({ ok: false, error });
  });
});
