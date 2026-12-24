import type { NearbyGauge } from '@rowing/core';

/**
 * Nearby gauges with those from a wider search added, nearest first. The wider search never
 * replaces the first one: USGS cuts long answers short, so near a city it can lack close gauges.
 */
export function gaugesInReach(
  nearby: readonly NearbyGauge[],
  farther: readonly NearbyGauge[],
): NearbyGauge[] {
  const listed = new Set(nearby.map((g) => g.ref));
  return [...nearby, ...farther.filter((g) => !listed.has(g.ref))].sort(
    (a, b) => a.distanceKm - b.distanceKm,
  );
}
