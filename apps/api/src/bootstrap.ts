import { Hono } from 'hono';
import { createNominatimAdapter } from './adapters/nominatim/nominatim.ts';
import { NOMINATIM_MIN_INTERVAL_MS } from './adapters/nominatim/requests.ts';
import { createNwpsAdapter } from './adapters/nwps/nwps.ts';
import { createNwsAdapter } from './adapters/nws/nws.ts';
import { createThreeDhpAdapter } from './adapters/threedhp/threedhp.ts';
import { createUsgsAdapter } from './adapters/usgs/usgs.ts';
import { createApp } from './app.ts';
import { type Config, loadConfig } from './config.ts';
import { type ConnectionOptions, createDatabase } from './db/client.ts';
import { createPendingWrites } from './db/pendingWrites.ts';
import { getConditions } from './services/conditions.ts';
import { saveDailyForecasts } from './services/dailyForecasts.ts';
import { createErrorLog } from './services/errorLog.ts';
import { createForecastArchive } from './services/forecastArchive.ts';
import { createPlaceSearch } from './services/places.ts';
import { createDatabaseGate } from './services/requestGate.ts';
import { createRiverShapes } from './services/riverShape.ts';
import { createSourceCache } from './services/sourceCache.ts';
import { saveForecast } from './services/stageFlow.ts';

// Validates the environment and, if it's wrong, logs every problem by variable name before
// throwing. Each entry point then stops in its own way.
export function loadConfigOrReport(env: Record<string, string | undefined>): Config {
  try {
    return loadConfig(env);
  } catch (error) {
    console.error(error instanceof Error ? error.message : error);
    console.error('See .env.example for the variables the API needs.');
    throw error;
  }
}

// What the API and the daily job share: the database, NWPS, and keeping its forecasts.
function createForecastSaving(config: Config, connection: ConnectionOptions, graceMs?: number) {
  const { db } = createDatabase(config.databaseUrl, connection);
  const writes = createPendingWrites(graceMs === undefined ? {} : { graceMs });
  // Every warning the API logs is also recorded in error_events (decision 0018).
  const errorLog = createErrorLog({ db, writes });
  const { logger } = errorLog;
  const nwps = createNwpsAdapter({ logger });
  const cache = createSourceCache({ db, logger, writes });
  const archive = createForecastArchive({ db, logger, writes });
  const save = (lid: string) => saveForecast({ nwps, cache, archive }, lid);
  return { db, writes, errorLog, logger, nwps, cache, archive, save };
}

// The API with its real adapters, cache, and database.
export function createApi(config: Config, connection: ConnectionOptions = {}) {
  const { db, writes, errorLog, logger, nwps, cache, archive, save } = createForecastSaving(
    config,
    connection,
  );
  const usgs = createUsgsAdapter({
    logger,
    ...(config.usgsApiKey ? { apiKey: config.usgsApiKey } : {}),
  });
  const nws = createNwsAdapter({ userAgent: config.nwsUserAgent, logger });
  const now = () => new Date();

  // Nominatim asks for a User-Agent that identifies the app; NWS_USER_AGENT already does.
  const geocoder = createNominatimAdapter({
    userAgent: config.nwsUserAgent,
    logger,
    gate: createDatabaseGate({ db, name: 'nominatim', minIntervalMs: NOMINATIM_MIN_INTERVAL_MS }),
  });

  return createApp({
    usgs,
    conditions: (input) => getConditions(input, { usgs, nwps, nws, cache, now, archive }),
    river: createRiverShapes({ source: createThreeDhpAdapter({ logger }), cache }),
    ...(config.geocodingEnabled ? { searchPlaces: createPlaceSearch({ geocoder, cache }) } : {}),
    errorLog,
    settleWrites: writes.settle,
    unsavedForecasts: archive.unsaved,
    saveForecast: async (lid) => {
      await save(lid);
    },
  });
}

// Neon's pooled connection (decision 0017). Prepared statements are off, which works with any
// transaction pooler. Each function instance keeps a few connections and closes idle ones, and
// connecting allows for Neon waking: about 1 s from suspend, and up to 7 s seen when it also has to
// restore a branch it archived after a day without use (#166).
export const POOLED_CONNECTION: ConnectionOptions = {
  prepare: false,
  max: 5,
  idle_timeout: 20,
  connect_timeout: 15,
};

// The API as deployed on Vercel. Vercel passes /api/* to the API with the prefix kept, unlike
// the Vite dev proxy, which strips it, so the app is mounted under /api here.
export function createDeployedApp(env: Record<string, string | undefined>) {
  return new Hono().route('/api', createApi(loadConfigOrReport(env), POOLED_CONNECTION));
}

const JOB_GRACE_MS = 10_000; // nobody is waiting for the job's response, so its writes get longer

// The daily forecast job as deployed on Vercel (vercel.json). Its function has no public address,
// so only Vercel's scheduler can call it. The status shows in the schedule's history.
export function createDailyForecastJob(env: Record<string, string | undefined>) {
  const config = loadConfigOrReport(env);
  const { db, writes, logger, archive, save } = createForecastSaving(
    config,
    POOLED_CONNECTION,
    JOB_GRACE_MS,
  );
  return new Hono().post('*', async (c) => {
    try {
      const result = await saveDailyForecasts({ db, logger, save, unsaved: archive.unsaved });
      return c.json(result, result.missed.length > 0 ? 500 : 200);
    } catch {
      return c.json({ error: 'could not list gauges' }, 500); // already logged
    } finally {
      await writes.settle();
    }
  });
}
