import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CLOSE_TO_LIMIT, maxAgeHours } from '@rowing/core';
import { describe, expect, it } from 'vitest';
import { FIRST_STEP_HOURS, FORECAST_DISAGREEMENT } from './riverHours.ts';

// docs/DOMAIN.md states these limits in words for people; the code holds them as constants. Each test reads
// the number from the doc's own sentence and checks it against the constant, so changing one without the
// other fails here (#152). CI runs on changes to DOMAIN.md for this reason (.github/workflows/ci.yml).
const domain = readFileSync(
  fileURLToPath(new URL('../../../../docs/DOMAIN.md', import.meta.url)),
  'utf8',
);

// The number in the one sentence that matches `pattern`. Fails, rather than passing, if the sentence is gone.
function stated(pattern: RegExp): number {
  const matches = [...domain.matchAll(new RegExp(pattern, 'g'))];
  expect(matches, `DOMAIN.md should state ${pattern} once`).toHaveLength(1);
  return Number(matches[0]?.[1]);
}

describe('limits stated in docs/DOMAIN.md match the code', () => {
  it('maximum ages, under "Old readings"', () => {
    const flow = stated(/Flow and gauge height observations: older than (\d+) hours is stale/);
    expect(maxAgeHours.flow.observation).toBe(flow);
    expect(maxAgeHours.gaugeHeight.observation).toBe(flow);
    expect(maxAgeHours.waterTemp.observation).toBe(
      stated(/Water temperature observations: older than (\d+) hours is stale/),
    );
    const nwps = stated(/NWPS flow forecasts: an issue time older than (\d+) hours is stale/);
    expect(maxAgeHours.flow.forecast).toBe(nwps);
    expect(maxAgeHours.gaugeHeight.forecast).toBe(nwps);
    const nws = stated(/NWS weather forecasts: an update time older than (\d+) hours is stale/);
    for (const metric of [
      'airTemp',
      'windSpeed',
      'windGust',
      'windDirection',
      'precipChance',
      'dewPoint',
    ] as const) {
      expect(maxAgeHours[metric].forecast, metric).toBe(nws);
    }
  });

  it('how long the latest flow reading stands in without a forecast', () => {
    // riverHours holds the reading for its observation's maximum age (#117).
    expect(stated(/the latest reading stands in only for the next (\d+) hours/)).toBe(
      maxAgeHours.flow.observation,
    );
  });

  it('when a flow forecast is set aside, under "Measured now beats forecast for now"', () => {
    expect(
      stated(/unless the forecast for the measurement's hour is more than (\d+)% off it/) / 100,
    ).toBe(FORECAST_DISAGREEMENT);
    expect(stated(/its first step, if that is within (\d+) hours of the measurement/)).toBe(
      FIRST_STEP_HOURS,
    );
  });

  it('when a flow forecast is close to a maximum, under "Forecasts close to a flow limit"', () => {
    expect(stated(/within a maximum flow limit but above (\d+)% of it/) / 100).toBe(CLOSE_TO_LIMIT);
  });
});
