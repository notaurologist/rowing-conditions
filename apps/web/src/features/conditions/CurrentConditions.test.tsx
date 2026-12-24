import { type RuleSet, type SavedLocation, toInternal } from '@rowing/core';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import montague from '../../../test/fixtures/conditions-montague.json' with { type: 'json' };
import { createStorage } from '../../lib/storage.ts';
import { StorageContext } from '../../lib/useStoredData.ts';
import { CurrentConditions } from './CurrentConditions.tsx';

const LOADED_AT = Date.parse('2026-10-26T12:35:00.000Z');
const location: SavedLocation = {
  id: 'l',
  name: 'Turners Falls',
  lat: 42.6,
  lon: -72.55,
  gaugeRef: 'usgs:USGS-01170500',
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
      value: toInternal('windGust', 90, 'mph'),
      enteredUnit: 'mph',
    },
  ],
};

// Renders conditions loaded at LOADED_AT with the page's clock at `clock`.
function render(clock: number) {
  vi.useFakeTimers({ now: clock, toFake: ['Date'] });
  const client = new QueryClient({
    defaultOptions: { queries: { staleTime: Number.POSITIVE_INFINITY } },
  });
  client.setQueryData(
    ['conditions', location.lat, location.lon, location.gaugeRef, []],
    structuredClone(montague),
    { updatedAt: LOADED_AT },
  );
  const store = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
  return renderToStaticMarkup(
    <StorageContext value={createStorage(store)}>
      <QueryClientProvider client={client}>
        <CurrentConditions
          location={location}
          units="us"
          choices={[{ ruleSet, boatClassId: 'all', selected: true }]}
          onEditLimits={() => {}}
        />
      </QueryClientProvider>
    </StorageContext>,
  );
}

describe('CurrentConditions', () => {
  afterEach(() => void vi.useRealTimers());

  it('judges new data by when it loaded, not by a clock 10 hours old (#165)', () => {
    const html = render(LOADED_AT - 10 * 3_600_000);
    expect(html).toContain('Within limits');
    expect(html).toBe(render(LOADED_AT));
  });
});
