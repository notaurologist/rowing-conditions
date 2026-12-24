import { activeAlertNames } from '@rowing/core';
import type { Conditions } from '../../lib/api.ts';
import { formatAge } from '../../lib/format.ts';

/** An answered check older than this gives its age: NWS may have issued alerts since. */
export const ALERTS_OLD_AFTER_MINUTES = 60;

/**
 * The line under the headline that names NWS's alerts, or null when a recent check found none.
 * A failed or old check always gets a line, so its silence isn't read as no alerts.
 */
export function alertsLine(
  { alerts, alertsStatus }: Pick<Conditions, 'alerts' | 'alertsStatus'>,
  now: string,
): string | null {
  const { status, fetchedAt } = alertsStatus;
  const names = activeAlertNames(alerts, now).join(', ');
  // error: no list was received, or a copy kept from before alerts had a status (#161).
  if (status === 'error' || !fetchedAt) {
    return names ? `NWS alerts, may be out of date: ${names}` : "NWS alerts couldn't be loaded";
  }
  const age = formatAge(fetchedAt, now);
  const old = Date.parse(now) - Date.parse(fetchedAt) > ALERTS_OLD_AFTER_MINUTES * 60_000;
  if (names)
    return status === 'stale' || old
      ? `NWS alerts, as of ${age}: ${names}`
      : `NWS alerts: ${names}`;
  if (status === 'stale') return `Couldn't check for new NWS alerts (last checked ${age})`;
  return old ? `NWS alerts last checked ${age}` : null;
}
