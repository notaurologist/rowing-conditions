import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ErrorBoundary } from './ErrorBoundary.tsx';
import { MapLoadProblem } from './MapLoadProblem.tsx';

// Server rendering doesn't run error boundaries, so this renders one already in its error state.
function afterError(props: ConstructorParameters<typeof ErrorBoundary>[0]) {
  const boundary = new ErrorBoundary(props);
  boundary.state = ErrorBoundary.getDerivedStateFromError(new Error('Import failed'));
  return renderToStaticMarkup(boundary.render());
}

describe('ErrorBoundary', () => {
  it('shows the full-page message at the root', () => {
    const html = afterError({ children: 'page' });
    expect(html).toContain('Something went wrong');
    expect(html).toContain('Import failed');
  });

  it('shows only the fallback around a map, with a way to retry', () => {
    const html = afterError({
      children: 'map',
      fallback: <MapLoadProblem>The rest still works.</MapLoadProblem>,
    });
    expect(html).not.toContain('Something went wrong');
    expect(html).toContain('role="alert"');
    expect(html).toContain('Couldn&#x27;t load the map.');
    expect(html).toContain('Reload page</button>');
  });
});
