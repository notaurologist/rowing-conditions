import { ForecastPoint, Reading, UtcTime } from '@rowing/core';
import { z } from 'zod';
import type { FlowForecastSource } from '../adapters/types.ts';
import type { ForecastArchive } from './forecastArchive.ts';
import { cacheTtlMs, type SourceCache } from './sourceCache.ts';

const StageFlowPayload = z.object({
  observed: z.array(Reading),
  forecast: z.array(ForecastPoint),
  issuedAt: UtcTime.nullable(),
});
type StageFlowPayload = z.infer<typeof StageFlowPayload>;

export interface StageFlowDeps {
  nwps: Pick<FlowForecastSource, 'getStageFlow'>;
  cache: SourceCache;
  archive?: ForecastArchive; // keeps each NWPS forecast fetched (#81)
}

async function keep(archive: ForecastArchive | undefined, lid: string, data: StageFlowPayload) {
  if (data.issuedAt && data.forecast.length > 0)
    await archive?.record(lid, data.issuedAt, data.forecast);
}

// An NWPS gauge's stages and flow forecast, through the cache. Each new forecast is kept, so it
// can later be compared with what was measured (#81), but nothing waits here for that: a forecast
// still being saved when the response goes out is named in it (UNSAVED_FORECAST_HEADER).
export function getStageFlow(
  { nwps, cache, archive }: StageFlowDeps,
  lid: string,
  options?: { waitForCache?: boolean },
) {
  return cache.get(
    `nwps:stageflow:${lid}`,
    cacheTtlMs.nwpsStageFlow,
    StageFlowPayload,
    async () => {
      const result = await nwps.getStageFlow(lid);
      if (result.ok) void keep(archive, lid, result.data);
      return result;
    },
    options,
  );
}

// Finishes keeping a forecast that a slow database hadn't saved when its response went out
// (#166). It takes the forecast from wherever it now is: this instance's memory, the cache, or
// NWPS. Saving one that's already kept changes nothing. False when NWPS couldn't be reached.
export async function saveForecast(deps: StageFlowDeps, lid: string): Promise<boolean> {
  const result = await getStageFlow(deps, lid, { waitForCache: true });
  if (result.status !== 'error') await keep(deps.archive, lid, result.data);
  return result.status === 'ok';
}
