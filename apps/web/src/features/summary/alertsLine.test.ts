import type { Alert } from '@rowing/core';
import { describe, expect, it } from 'vitest';
import { alertsLine } from './alertsLine.ts';

const NOW = '2026-12-24T17:00:00.000Z';
const minutesAgo = (n: number) => new Date(Date.parse(NOW) - n * 60_000).toISOString();
const alert = (event: string, severity: Alert['severity'], ends: string | null = null): Alert => ({
  id: event,
  event,
  headline: null,
  severity,
  onset: null,
  ends,
});
const three = [
  alert('Wind Advisory', 'Moderate'),
  alert('Flood Warning', 'Severe'),
  alert('Flood Watch', 'Severe'),
];
const ended = [alert('Flood Watch', 'Severe', minutesAgo(1))];
const ok = { status: 'ok', fetchedAt: minutesAgo(3) } as const;
const stale = { status: 'stale', fetchedAt: minutesAgo(180) } as const;

describe('alertsLine', () => {
  it('names every alert, most severe first', () => {
    expect(alertsLine({ alerts: three, alertsStatus: ok }, NOW)).toBe(
      'NWS alerts: Flood Warning, Flood Watch, Wind Advisory',
    );
  });

  it('is absent when a recent check found none, or only ones that have ended', () => {
    expect(alertsLine({ alerts: [], alertsStatus: ok }, NOW)).toBeNull();
    expect(alertsLine({ alerts: ended, alertsStatus: ok }, NOW)).toBeNull();
  });

  it('says the alerts could not be loaded when the request failed', () => {
    const alertsStatus = { status: 'error' } as const;
    expect(alertsLine({ alerts: [], alertsStatus }, NOW)).toBe("NWS alerts couldn't be loaded");
    expect(alertsLine({ alerts: ended, alertsStatus }, NOW)).toBe("NWS alerts couldn't be loaded");
  });

  it('doubts alerts in a copy kept from before they had a status', () => {
    expect(alertsLine({ alerts: three, alertsStatus: { status: 'error' } }, NOW)).toBe(
      'NWS alerts, may be out of date: Flood Warning, Flood Watch, Wind Advisory',
    );
  });

  it('gives the age of a stale list, and never reads an empty one as no alerts', () => {
    expect(alertsLine({ alerts: three, alertsStatus: stale }, NOW)).toBe(
      'NWS alerts, as of 3 h ago: Flood Warning, Flood Watch, Wind Advisory',
    );
    for (const alerts of [[], ended]) {
      expect(alertsLine({ alerts, alertsStatus: stale }, NOW)).toBe(
        "Couldn't check for new NWS alerts (last checked 3 h ago)",
      );
    }
  });

  it('gives the age of an answered check over an hour old, as in a saved copy', () => {
    const at = (n: number) => ({ status: 'ok', fetchedAt: minutesAgo(n) }) as const;
    expect(alertsLine({ alerts: [], alertsStatus: at(60) }, NOW)).toBeNull();
    expect(alertsLine({ alerts: [], alertsStatus: at(61) }, NOW)).toBe(
      'NWS alerts last checked 1 h 1 min ago',
    );
    expect(alertsLine({ alerts: ended, alertsStatus: at(300) }, NOW)).toBe(
      'NWS alerts last checked 5 h ago',
    );
    expect(alertsLine({ alerts: three, alertsStatus: at(300) }, NOW)).toBe(
      'NWS alerts, as of 5 h ago: Flood Warning, Flood Watch, Wind Advisory',
    );
  });
});
