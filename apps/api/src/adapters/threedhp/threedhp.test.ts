import { describe, expect, it, vi } from 'vitest';
import { fixture, json, routedFetch } from '../../../test/fixtures.ts';
import { createThreeDhpAdapter } from './threedhp.ts';

const LINES = '/FeatureServer/50/query';
const BODIES = '/FeatureServer/60/query';
const line = (attributes: Record<string, unknown> = {}) => ({
  attributes: {
    id3dhp: 'A',
    gnisidlabel: null,
    levelpath: 7,
    hydrosequence: 3,
    flowdirection: 1,
    waterbodyid3dhp: '',
    ...attributes,
  },
  geometry: {
    paths: [
      [
        [-90, 45],
        [-90, 44],
      ],
    ],
  },
});

const adapterWith = (lines: unknown, bodies: unknown = { features: [] }) => {
  const logger = { warn: vi.fn() };
  const fetch = routedFetch([
    { path: LINES, respond: json(lines) },
    { path: BODIES, respond: json(bodies) },
  ]);
  return { adapter: createThreeDhpAdapter({ fetch, logger }), fetch, logger };
};

describe('3DHP adapter', () => {
  it('reads recorded lines and water', async () => {
    const adapter = createThreeDhpAdapter({
      fetch: routedFetch([
        { path: LINES, respond: fixture('3dhp/flowlines-oklahoma-river') },
        { path: BODIES, respond: fixture('3dhp/waterbodies-oklahoma-river') },
      ]),
    });
    const result = await adapter.getWater(35.454, -97.5, 3.1);
    if (!result.ok) throw new Error(result.error.message);
    expect(result.data.flowlines.map((f) => f.name)).toContain('North Canadian River');
    expect(result.data.waters.some((w) => w.kind === 'river' && w.rings.length > 1)).toBe(true);
    expect(result.data.waters.some((w) => w.kind === 'lake')).toBe(true);
  });

  it('asks both layers for a box around the point, in degrees', async () => {
    const { adapter, fetch } = adapterWith({ features: [] });
    await adapter.getWater(45, -90, 1);
    expect(fetch.calls).toHaveLength(2);
    const query = new URL(fetch.calls[0] ?? '').searchParams;
    expect(query.get('geometry')).toBe('-90.01272,44.99101,-89.98728,45.00899');
    expect([query.get('inSR'), query.get('outSR')]).toEqual(['4326', '4326']);
  });

  it('leaves out a line without a known order or direction', async () => {
    const { adapter } = adapterWith({
      features: [
        line(),
        line({ levelpath: null }),
        line({ hydrosequence: null }),
        line({ flowdirection: 0 }),
      ],
    });
    const result = await adapter.getWater(45, -90, 1);
    expect(result.ok && result.data.flowlines).toEqual([
      {
        river: 7,
        order: 3,
        name: null,
        waterId: null,
        points: [
          [-90, 45],
          [-90, 44],
        ],
      },
    ]);
  });

  it('reports a failed query, which answers 200 with an error', async () => {
    const { adapter, logger } = adapterWith({ error: { code: 400, message: 'Invalid query' } });
    expect(await adapter.getWater(45, -90, 1)).toMatchObject({
      ok: false,
      error: { source: '3dhp', kind: 'parse' },
    });
    expect(JSON.stringify(logger.warn.mock.calls)).not.toMatch(/-90|44\.99/); // no location logged
  });

  it('notes when an answer was cut short', async () => {
    const { adapter, logger } = adapterWith({ features: [], exceededTransferLimit: true });
    expect((await adapter.getWater(45, -90, 1)).ok).toBe(true);
    expect(logger.warn).toHaveBeenCalledOnce();
  });
});
