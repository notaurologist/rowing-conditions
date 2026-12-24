import { z } from 'zod';
import { DaylightTimes } from '../daylight/daylight.ts';
import { Trend } from '../series/trend.ts';
import { Alert } from './alert.ts';
import { Gauge } from './gauge.ts';
import { SourceId, UtcTime } from './measurement.ts';
import { ForecastPoint, Reading } from './readings.ts';

export const SourceStatus = z.object({
  id: SourceId,
  status: z.enum(['ok', 'stale', 'error']),
  // The oldest data from this source in the response. Lookups such as gauge metadata don't count
  // (#164), so it's absent when they are all the source supplied.
  fetchedAt: UtcTime.optional(),
  message: z.string().optional(),
});
export type SourceStatus = z.infer<typeof SourceStatus>;

// How the alerts request itself went, apart from the other calls to the same source (#161).
// stale: the request failed and the alerts are the last list received. error: nothing to show.
export const AlertsStatus = SourceStatus.pick({ status: true, fetchedAt: true });
export type AlertsStatus = z.infer<typeof AlertsStatus>;

// A flow forecast set aside because it disagreed with the latest reading (#82), kept so the app
// can show it, dashed and never compared against limits (#144). Values are m³/s.
export const FlowSetAside = z.object({
  gaugeRef: z.string(),
  issuedAt: UtcTime,
  measured: z.number(),
  measuredAt: UtcTime,
  forecastForMeasurement: z.number(), // for the measurement's hour, or its first step when it starts later (#169)
  points: z.array(z.object({ time: UtcTime, flow: z.number() })), // forecast hours in the window
});
export type FlowSetAside = z.infer<typeof FlowSetAside>;

// The /conditions response. Here rather than in the API so a client can re-validate a copy
// it kept, such as the web app's last loaded conditions for offline use.
export const ConditionsResponse = z.object({
  location: z.object({
    lat: z.number(),
    lon: z.number(),
    timezone: z.string().nullable(), // IANA, from NWS; null if unavailable
    place: z.string().optional(),
  }),
  gauge: Gauge.pick({ ref: true, name: true, lat: true, lon: true }).optional(),
  current: z.array(Reading),
  // Flow and gauge height trends at the display gauge, one per metric the gauge reports. Defaults
  // to none so a copy kept from before trends were added still parses.
  trends: z.array(Trend).default([]),
  // Set-aside flow forecasts for the display gauge and rule-set gauges. Defaults to none so a copy
  // kept from before it existed still parses.
  flowSetAside: z.array(FlowSetAside).default([]),
  currentBasis: z.enum(['station', 'forecast']).optional(),
  station: z.object({ id: z.string(), name: z.string(), distanceKm: z.number() }).optional(),
  forecast: z.array(ForecastPoint), // hourly points from the current hour
  // Flow from gauges named by rule sets. name is absent when the gauge's metadata didn't load.
  flowSeries: z.array(
    z.object({ gaugeRef: z.string(), name: z.string().optional(), points: z.array(ForecastPoint) }),
  ),
  daylight: z.array(DaylightTimes),
  alerts: z.array(Alert),
  // Defaults to error so a copy kept from before it existed still parses, and its empty list isn't
  // taken to mean there were no alerts.
  alertsStatus: AlertsStatus.default({ status: 'error' }),
  sources: z.array(SourceStatus),
});
export type ConditionsResponse = z.infer<typeof ConditionsResponse>;
