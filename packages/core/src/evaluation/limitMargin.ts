import type { HourResult } from '../types/evaluation.ts';
import type { Metric, Unit } from '../types/measurement.ts';
import type { Threshold } from '../types/rules.ts';
import { roundHalfAwayFromZero, toInternal, unitDecimals } from '../units/units.ts';

export interface LimitMargin {
  thresholdId: string;
  metric: Metric;
  comparison: Threshold['comparison'];
  passes: boolean;
  limit: number; // rounded, in unit
  gap: number; // between the value and the limit, never negative; rounded, in unit
  unit: Unit; // the unit the limit was entered in
}

// How far an hour is from the limit that matters most among `thresholds`: the one failed by the
// most, or the closest when none fails (#163). It reads evaluateHour's own comparisons, so it can't
// disagree with the hour's status. Null when none of the thresholds could be compared: a value
// that is missing, stale or flagged has no margin. The thresholds must share a kind of quantity,
// such as wind speed and gusts, so that their gaps can be ranked.
export function limitMargin(
  hour: HourResult,
  thresholds: readonly Threshold[],
): LimitMargin | null {
  let best: { margin: LimitMargin; size: number } | null = null;
  for (const { id, metric, comparison } of thresholds) {
    const failure = hour.failures.find((f) => f.kind === 'limit' && f.thresholdId === id);
    const pass = hour.passes.find((p) => p.thresholdId === id);
    const compared = failure?.kind === 'limit' ? failure : pass;
    if (compared === undefined) continue;
    const { value, limit, unit } = compared;
    const passes = compared === pass;
    // Ranked in the internal unit, since limits in one row can be entered in different units.
    const size = Math.abs(toInternal(metric, value, unit) - toInternal(metric, limit, unit));
    const better =
      best === null ||
      (passes === best.margin.passes ? (passes ? size < best.size : size > best.size) : !passes);
    if (!better) continue;
    const gap = roundHalfAwayFromZero(Math.abs(value - limit), unitDecimals[unit]);
    best = { margin: { thresholdId: id, metric, comparison, passes, limit, gap, unit }, size };
  }
  return best?.margin ?? null;
}
