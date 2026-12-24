import type { ForecastPoint, GaugeRef, Metric } from '@rowing/core';
import type { Conditions } from './api.ts';

/** What a gauge supplies. Everything else comes from the weather service. */
export const GAUGE_METRICS: readonly Metric[] = ['flow', 'gaugeHeight', 'waterTemp'];

function failed({ sources }: Pick<Conditions, 'sources'>, ref: string): boolean {
  const source = ref.slice(0, ref.indexOf(':'));
  return sources.some((s) => s.id === source && s.status === 'error');
}

/**
 * Whether the location has a gauge that gave nothing because its source failed. A location saved
 * without a gauge isn't unreached: it has none (#185).
 */
export function gaugeUnreached(
  conditions: Pick<Conditions, 'sources' | 'current'>,
  gaugeRef: string | undefined,
): boolean {
  return (
    gaugeRef !== undefined &&
    failed(conditions, gaugeRef) &&
    !conditions.current.some((r) => GAUGE_METRICS.includes(r.metric))
  );
}

/**
 * The metrics missing because a gauge couldn't be reached, for one rule set. Its flow comes from
 * the gauge it names, if it names one, and the rest from the location's own.
 */
export function unreachedMetrics(
  conditions: Pick<Conditions, 'sources' | 'current'>,
  gaugeRef: string | undefined,
  evaluated: { flowGauge: { ref: GaugeRef } | null; forecast: readonly ForecastPoint[] } | null,
): Metric[] {
  const own = gaugeUnreached(conditions, gaugeRef) ? GAUGE_METRICS : [];
  if (!evaluated?.flowGauge) return [...own];
  const named =
    failed(conditions, evaluated.flowGauge.ref) &&
    !evaluated.forecast.some((p) => typeof p.values.flow === 'number');
  return [...(named ? (['flow'] as const) : []), ...own.filter((m) => m !== 'flow')];
}
