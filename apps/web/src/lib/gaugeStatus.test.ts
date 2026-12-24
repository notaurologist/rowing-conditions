import { describe, expect, it } from 'vitest';
import type { Conditions } from './api.ts';
import { gaugeUnreached, unreachedMetrics } from './gaugeStatus.ts';

const MONTAGUE = 'usgs:USGS-01170500';
const NAMED = 'usgs:USGS-01169000';
const failed = {
  sources: [{ id: 'usgs', status: 'error', message: 'HTTP 429' }],
  current: [],
} as unknown as Conditions;
const flow = { metric: 'flow', source: 'usgs' } as Conditions['current'][number];

describe('gaugeUnreached', () => {
  it('is true only for a location with a gauge whose source failed', () => {
    expect(gaugeUnreached(failed, MONTAGUE)).toBe(true);
    expect(gaugeUnreached(failed, undefined)).toBe(false);
    expect(gaugeUnreached({ ...failed, sources: [] }, MONTAGUE)).toBe(false);
  });

  it('is false when readings arrived, though another request failed', () => {
    expect(gaugeUnreached({ ...failed, current: [flow] }, MONTAGUE)).toBe(false);
  });

  it('goes by the source the gauge belongs to', () => {
    expect(gaugeUnreached(failed, 'nwps:MNTM3')).toBe(false);
  });
});

describe('unreachedMetrics', () => {
  const evaluated = (cfs?: number) => ({
    flowGauge: { ref: NAMED },
    forecast: [{ time: '', values: cfs === undefined ? {} : { flow: cfs }, provenance: {} }],
  });

  it('covers what the location’s own gauge measures', () => {
    expect(unreachedMetrics(failed, MONTAGUE, null)).toEqual(['flow', 'gaugeHeight', 'waterTemp']);
  });

  it('takes flow from the gauge a rule set names', () => {
    expect(unreachedMetrics(failed, undefined, evaluated())).toEqual(['flow']);
    expect(unreachedMetrics(failed, MONTAGUE, evaluated(90))).toEqual(['gaugeHeight', 'waterTemp']);
  });
});
