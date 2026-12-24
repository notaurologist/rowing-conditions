import { describe, expect, it } from 'vitest';
import type { Alert } from '../types/alert.ts';
import { activeAlertNames } from './activeAlerts.ts';

const NOW = '2026-12-24T17:00:00.000Z';
let id = 0;
const alert = (event: string, rest: Partial<Alert> = {}): Alert => ({
  id: `a${id++}`,
  event,
  headline: null,
  severity: 'Severe',
  onset: '2026-12-24T06:00:00.000Z',
  ends: '2026-12-25T15:00:00.000Z',
  ...rest,
});

describe('activeAlertNames', () => {
  it('puts the most severe first, with unknown severity last', () => {
    const alerts = (['Unknown', 'Minor', 'Extreme', 'Moderate', 'Severe'] as const).map(
      (severity) => alert(severity, { severity }),
    );
    expect(activeAlertNames(alerts, NOW)).toEqual([
      'Extreme',
      'Severe',
      'Moderate',
      'Minor',
      'Unknown',
    ]);
  });

  it('keeps the order received among equals, and leaves the list it was given alone', () => {
    const alerts = [
      alert('Wind Advisory', { severity: 'Moderate' }),
      alert('Flood Watch'),
      alert('Flood Warning'),
    ];
    expect(activeAlertNames(alerts, NOW)).toEqual([
      'Flood Watch',
      'Flood Warning',
      'Wind Advisory',
    ]);
    expect(alerts[0]?.event).toBe('Wind Advisory');
  });

  it('lists a repeated name once, at its most severe', () => {
    const alerts = [
      alert('Flood Warning', { severity: 'Minor' }),
      alert('Wind Advisory', { severity: 'Moderate' }),
      alert('Flood Warning', { severity: 'Severe' }),
    ];
    expect(activeAlertNames(alerts, NOW)).toEqual(['Flood Warning', 'Wind Advisory']);
  });

  it('leaves out an alert from the moment it ends', () => {
    expect(activeAlertNames([alert('Flood Watch', { ends: NOW })], NOW)).toEqual([]);
    expect(
      activeAlertNames([alert('Flood Watch', { ends: '2026-12-24T17:00:01.000Z' })], NOW),
    ).toEqual(['Flood Watch']);
  });

  it('still names an alert when another of the same name has ended', () => {
    const alerts = [alert('Flood Warning', { ends: NOW }), alert('Flood Warning')];
    expect(activeAlertNames(alerts, NOW)).toEqual(['Flood Warning']);
  });

  it('includes an alert that starts later, and one with no start or end', () => {
    const alerts = [
      alert('Flood Warning', { onset: '2026-12-25T20:34:00.000Z', ends: null }),
      alert('Dense Fog Advisory', { onset: null, ends: null }),
    ];
    expect(activeAlertNames(alerts, NOW)).toEqual(['Flood Warning', 'Dense Fog Advisory']);
  });
});
