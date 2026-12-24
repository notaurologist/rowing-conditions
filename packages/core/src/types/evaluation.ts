import { z } from 'zod';
import { Id, Metric, Unit, UtcTime } from './measurement.ts';

// Probably within: within every limit, but at least one value is one the app has a named reason to
// doubt (DoubtReason, decision 0020).
export const EvaluationStatus = z.enum(['within', 'probablyWithin', 'outside', 'unknown']);
export type EvaluationStatus = z.infer<typeof EvaluationStatus>;

export const UnknownReason = z.enum([
  'missing', // the source supplies the metric but has no value for this hour
  'stale', // older than the metric's maximum age
  'qualified', // carries a qualifier that makes it unreliable
  'reversed', // negative flow: the river running backward, shown but never compared (#116)
  'noSource', // no source at this location reports the metric
  'noForecast', // no forecast for this hour, and the last reading is too far back to stand in (#117)
  'forecastDisagrees', // the forecast was set aside: it disagreed with the latest reading (#82)
]);
export type UnknownReason = z.infer<typeof UnknownReason>;

// Why the app doubts a value it still compares, in the order the UI gives them (decision 0020).
export const DoubtReason = z.enum([
  'forecastDisagrees', // the flow forecast was set aside: it disagreed with the latest reading (#82)
  'forecastUnconfirmed', // the latest reading is flagged or null, so it can't confirm the forecast (#169)
  'closeToLimit', // the flow forecast is within a maximum, but above 75% of it (#168, decision 0036)
]);
export type DoubtReason = z.infer<typeof DoubtReason>;

// Context only; never affects status. Twilight is civil twilight.
export const LightLevel = z.enum(['daylight', 'twilight', 'dark']);
export type LightLevel = z.infer<typeof LightLevel>;

// A value compared with a limit, both as evaluation compared them.
const Comparison = z.object({
  thresholdId: Id,
  metric: Metric,
  value: z.number(), // rounded, in unit
  limit: z.number(), // rounded, in unit
  unit: Unit, // the unit the limit was entered in
  doubtful: z.literal(true).optional(), // the value is one the app doubts (decision 0020)
});

export const Failure = z.discriminatedUnion('kind', [
  Comparison.extend({ kind: z.literal('limit') }),
  z.object({ kind: z.literal('daylight') }), // hour entirely outside the daylight window
]);
export type Failure = z.infer<typeof Failure>;

export const HourResult = z.object({
  time: UtcTime,
  status: EvaluationStatus,
  light: LightLevel,
  failures: z.array(Failure),
  passes: z.array(Comparison), // limits met, so a margin comes from the same comparison (#163)
  unknowns: z.array(z.object({ thresholdId: Id, metric: Metric, reason: UnknownReason })),
  // Limits met or failed on a value the app doubts, and why (decision 0020). One entry per reason,
  // so a limit can be listed twice.
  doubtful: z.array(z.object({ thresholdId: Id, metric: Metric, reason: DoubtReason })).optional(),
});
export type HourResult = z.infer<typeof HourResult>;
