import { zValidator } from '@hono/zod-validator';
import { type ConditionsResponse, GaugeRef, type RiverShape } from '@rowing/core';
import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { z } from 'zod';
import type { SourceError, SourceResult } from './adapters/http.ts';
import type { FlowSource } from './adapters/types.ts';
import type { PendingWrites } from './db/pendingWrites.ts';
import type { ConditionsInput } from './services/conditions.ts';
import type { ErrorLog } from './services/errorLog.ts';
import type { SearchPlaces } from './services/places.ts';

export interface AppDeps {
  usgs: FlowSource;
  conditions: (input: ConditionsInput) => Promise<ConditionsResponse>;
  river?: (at: { lat: number; lon: number }) => Promise<SourceResult<RiverShape | null>>;
  searchPlaces?: SearchPlaces; // absent when place search is turned off (GEOCODING_ENABLED=false)
  errorLog?: Pick<ErrorLog, 'record'>; // absent in tests that don't need it
  settleWrites?: PendingWrites['settle']; // awaited before each response
  unsavedForecasts?: () => string[]; // NWPS gauges whose latest forecast isn't archived yet
  saveForecast?: (lid: string) => Promise<void>;
}

// NWPS gauge refs, comma-separated, whose forecast wasn't saved before the response went out
// because the database was slow. After loading conditions, the client asks for each with POST /forecasts/:ref,
// so the save finishes without anyone waiting for it (#166).
export const UNSAVED_FORECAST_HEADER = 'Unsaved-Forecast';

export const MAX_RADIUS_KM = 100;
export const DEFAULT_RADIUS_KM = 25;

// A decimal number in a query string. Rejects empty strings, which z.coerce would turn into 0.
const decimal = (min: number, max: number) =>
  z
    .string()
    .regex(/^-?\d+(\.\d+)?$/, 'Expected a decimal number')
    .transform(Number)
    .pipe(z.number().min(min).max(max));

const NearbyQuery = z.object({
  lat: decimal(-90, 90),
  lon: decimal(-180, 180),
  radiusKm: decimal(0.1, MAX_RADIUS_KM).optional(),
});

export const MAX_FLOW_GAUGES = 5;

const ConditionsQuery = z.object({
  lat: decimal(-90, 90),
  lon: decimal(-180, 180),
  gaugeRef: GaugeRef.optional(),
  // Comma-separated gauge refs named by rule sets, e.g. "nwps:MNTM3,usgs:USGS-01170500".
  flowGaugeRefs: z
    .string()
    .transform((v) => [
      ...new Set(
        v
          .split(',')
          .map((r) => r.trim())
          .filter(Boolean),
      ),
    ])
    .pipe(z.array(GaugeRef).max(MAX_FLOW_GAUGES))
    .optional(),
});

const RiverQuery = z.object({ lat: decimal(-90, 90), lon: decimal(-180, 180) });

const NwpsRef = z.string().regex(/^nwps:[A-Za-z0-9]{1,10}$/, 'Expected nwps:<id>');

const PlaceQuery = z.object({ q: z.string().trim().min(2).max(200) });

const upstreamError = (error: SourceError) => ({
  error: { source: error.source, kind: error.kind, message: error.message },
});

// Routes are chained so AppType carries every route for hono/client.
export function createApp(deps: AppDeps) {
  return (
    new Hono()
      // Unhandled exceptions are recorded (decision 0018) with the route pattern, never the
      // request's path or query, which can hold a location. The response says nothing more.
      .onError((error, c) => {
        if (error instanceof HTTPException) return error.getResponse();
        deps.errorLog?.record({
          level: 'error',
          message: 'unhandled exception',
          route: c.req.routePath,
          details: { name: error.name, message: error.message, stack: error.stack },
        });
        return c.json({ error: { message: 'Something went wrong on the server.' } }, 500);
      })
      // Database writes get a chance to finish before the response goes out, so a function instance
      // isn't frozen with them pending.
      .use(async (c, next) => {
        await next();
        await deps.settleWrites?.();
        const unsaved = deps.unsavedForecasts?.() ?? [];
        if (unsaved.length > 0)
          c.header(UNSAVED_FORECAST_HEADER, unsaved.map((lid) => `nwps:${lid}`).join(','));
      })

      .get('/health', (c) => c.json({ status: 'ok' }))

      // Always 200: each source's failure is reported in `sources`, never as a failed request.
      .get('/conditions', zValidator('query', ConditionsQuery), async (c) => {
        const { lat, lon, gaugeRef, flowGaugeRefs } = c.req.valid('query');
        const response = await deps.conditions({
          lat,
          lon,
          ...(gaugeRef ? { gaugeRef } : {}),
          ...(flowGaugeRefs?.length ? { flowGaugeRefs } : {}),
        });
        return c.json(response, 200);
      })

      // The river's shape around a location, for the map under the chart. Apart from /conditions, so
      // nothing else waits for it. `river` is null where no usable shape is mapped.
      .get('/river', zValidator('query', RiverQuery), async (c) => {
        const result = await deps.river?.(c.req.valid('query'));
        if (result && !result.ok) return c.json(upstreamError(result.error), 502);
        // A shape rarely changes, so the browser keeps it for a week. Private: the URL has a location.
        c.header('Cache-Control', 'private, max-age=604800');
        return c.json({ river: result?.data ?? null }, 200);
      })

      // Archives a gauge's current forecast. It takes nothing from the client but the gauge, and
      // goes through the cache, so repeating it doesn't send NWPS more requests.
      .post('/forecasts/:ref', zValidator('param', z.object({ ref: NwpsRef })), async (c) => {
        await deps.saveForecast?.(c.req.valid('param').ref.slice('nwps:'.length));
        return c.body(null, 204);
      })

      // Search runs only when the user submits, never per keystroke: Nominatim forbids autocomplete.
      .get('/places/search', zValidator('query', PlaceQuery), async (c) => {
        if (!deps.searchPlaces) {
          return c.json(
            { error: { message: 'Place search is turned off. Pick the location on the map.' } },
            503,
          );
        }
        const result = await deps.searchPlaces(c.req.valid('query').q);
        if (!result.ok) return c.json(upstreamError(result.error), 502);
        return c.json({ places: result.data }, 200);
      })

      .get('/gauges/nearby', zValidator('query', NearbyQuery), async (c) => {
        const { lat, lon, radiusKm = DEFAULT_RADIUS_KM } = c.req.valid('query');
        const result = await deps.usgs.findNearby(lat, lon, radiusKm);
        if (!result.ok) return c.json(upstreamError(result.error), 502);
        return c.json({ gauges: result.data }, 200);
      })

      .get('/gauges/:ref', zValidator('param', z.object({ ref: GaugeRef })), async (c) => {
        const { ref } = c.req.valid('param');
        const separator = ref.indexOf(':');
        const source = ref.slice(0, separator);
        const id = ref.slice(separator + 1);
        if (source !== 'usgs') {
          return c.json(
            { error: { message: `${source} gauges arrive with the NWPS adapter` } },
            501,
          );
        }

        const gauge = await deps.usgs.getGauge(id);
        if (!gauge.ok) return c.json(upstreamError(gauge.error), 502);
        if (gauge.data === null) return c.json({ error: { message: `No gauge ${ref}` } }, 404);

        // Partial success: metadata without readings is still useful, with the failure reported.
        const latest = await deps.usgs.getLatest(id);
        return c.json(
          {
            gauge: gauge.data,
            latest: latest.ok ? latest.data : [],
            sources: [
              latest.ok
                ? { id: 'usgs', status: 'ok' as const }
                : { id: 'usgs', status: 'error' as const, message: latest.error.message },
            ],
          },
          200,
        );
      })
  );
}

export type AppType = ReturnType<typeof createApp>;
