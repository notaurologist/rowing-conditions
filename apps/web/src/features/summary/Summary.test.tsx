import type { RuleSet, SavedLocation } from '@rowing/core';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import montague from '../../../test/fixtures/conditions-montague.json' with { type: 'json' };
import { NAMED_GAUGE, withNamedGauge } from '../../../test/namedGauge.ts';
import type { Conditions } from '../../lib/api.ts';
import { evaluateLocation } from '../timeline/evaluateLocation.ts';
import { Summary } from './Summary.tsx';

const conditions = {
  location: { lat: 42.5, lon: -72.43, timezone: 'America/New_York' },
  current: null,
  forecast: [],
  flowSeries: [],
  daylight: [],
  alerts: [],
  alertsStatus: { status: 'ok', fetchedAt: '2026-10-26T14:00:00.000Z' },
  sources: [],
} as unknown as Conditions; // only the fields the summary reads without a rule set

describe('Summary', () => {
  it('asks for the club’s limits when there are none to compare against', () => {
    const html = renderToString(
      <Summary
        conditions={conditions}
        evaluated={null}
        now="2026-10-26T14:00:00.000Z"
        onEditLimits={() => {}}
      />,
    );
    expect(html).toContain('No limits to compare against yet');
    expect(html).toContain('Enter your club’s limits</button>');
  });

  it('says the gauge couldn’t be reached only where the location has one (#185)', () => {
    const failed = {
      ...conditions,
      current: [],
      sources: [{ id: 'usgs', status: 'error', message: 'HTTP 429' }],
    } as unknown as Conditions;
    const html = (gaugeRef?: string) =>
      renderToString(
        <Summary
          conditions={failed}
          evaluated={null}
          now="2026-10-26T14:00:00.000Z"
          gaugeRef={gaugeRef}
          onEditLimits={() => {}}
        />,
      );
    expect(html('usgs:USGS-01170500')).toContain('Couldn’t reach the gauge (USGS 01170500)');
    expect(html()).not.toContain('Couldn’t reach');
  });

  it('names the gauge the rule set’s flow comes from, even at a weather-only location', () => {
    const lake: SavedLocation = {
      id: 'l',
      name: 'Lake Wyola',
      lat: 42.5,
      lon: -72.43,
      ruleSetIds: ['rs'],
    };
    const ruleSet: RuleSet = {
      id: 'rs',
      name: 'Club A',
      boatClasses: [{ id: 'all', name: 'All boats' }],
      thresholds: [
        {
          id: 'gust',
          metric: 'windGust',
          comparison: 'max',
          boundary: 'inclusive',
          value: 100,
          enteredUnit: 'mph',
        },
      ],
      flowGaugeRef: NAMED_GAUGE,
    };
    const named = withNamedGauge(structuredClone(montague) as Conditions, { weatherOnly: true });
    const now = '2026-10-26T12:35:00.000Z';
    const html = renderToString(
      <Summary
        conditions={named}
        evaluated={evaluateLocation(named, lake, ruleSet, now)}
        now={now}
        onEditLimits={() => {}}
      />,
    );
    expect(html).toContain('North River at Shattuckville, MA');
    expect(html).not.toContain('Weather only');
    // The time never splits from its AM or PM.
    expect(html.replace(/<(?!\/?h1)[^>]+>/g, '')).toMatch(
      /<h1[^>]*>Within limits now, until \d+:\d+\u00a0PM<\/h1>/,
    );
  });

  describe('the alerts line (#171)', () => {
    const NOW = '2026-10-26T12:35:00.000Z';
    const location: SavedLocation = {
      id: 'l',
      name: 'Turners Falls',
      lat: 42.6,
      lon: -72.55,
      gaugeRef: 'usgs:USGS-01170500',
      ruleSetIds: ['rs'],
    };
    const ruleSet = (thresholds: RuleSet['thresholds']): RuleSet => ({
      id: 'rs',
      name: 'Club A',
      boatClasses: [{ id: 'all', name: 'All boats' }],
      thresholds,
    });
    const gustLimit = ruleSet([
      {
        id: 'gust',
        metric: 'windGust',
        comparison: 'max',
        boundary: 'inclusive',
        value: 100,
        enteredUnit: 'mph',
      },
    ]);
    const warning: Conditions['alerts'][number] = {
      id: 'a1',
      event: 'Flood Warning',
      headline: null,
      severity: 'Severe',
      onset: null,
      ends: null,
    };
    const render = (alerts: Conditions['alerts'], rules: RuleSet | null) => {
      const c = {
        ...(structuredClone(montague) as Conditions),
        alerts,
        alertsStatus: { status: 'ok', fetchedAt: NOW } as const,
      };
      return renderToString(
        <Summary
          conditions={c}
          evaluated={rules && evaluateLocation(c, location, rules, NOW)}
          now={NOW}
          onEditLimits={() => {}}
        />,
      );
    };
    const LINE = /<a [^>]*href="#weather-alerts"[^>]*>.*?<\/a>/;

    it('links to the details, with or without a rule set or limits', () => {
      for (const rules of [gustLimit, ruleSet([]), null]) {
        const html = render([warning], rules);
        expect(html.match(LINE)?.[0]).toContain('NWS alerts: Flood Warning');
        expect(html.indexOf('</h1>')).toBeLessThan(html.search(LINE)); // under the headline
      }
    });

    it('is the only thing alerts change', () => {
      expect(render([warning], gustLimit).replace(LINE, '')).toBe(render([], gustLimit));
      expect(render([], gustLimit)).not.toContain('NWS alerts');
    });
  });
});
