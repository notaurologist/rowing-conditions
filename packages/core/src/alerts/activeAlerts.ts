import type { Alert } from '../types/alert.ts';

const SEVERITY_ORDER: readonly Alert['severity'][] = [
  'Extreme',
  'Severe',
  'Moderate',
  'Minor',
  'Unknown',
];

/**
 * The event names of the alerts that haven't ended, most severe first and each name once. An
 * alert that starts later is included, and so is one with no end time.
 */
export function activeAlertNames(alerts: readonly Alert[], now: string): string[] {
  const names = alerts
    .filter(({ ends }) => ends === null || Date.parse(ends) > Date.parse(now))
    .sort((a, b) => SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity))
    .map(({ event }) => event);
  return [...new Set(names)];
}
