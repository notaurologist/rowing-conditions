import { type ReactNode, useState } from 'react';
import { canReload } from '../lib/loadOnDemand.ts';

// Shown in place of a map whose file couldn't be loaded, so the rest of the page keeps working.
// Checks that the page can be reached first: reloading offline could lose the page altogether.
export function MapLoadProblem({ children }: { children: ReactNode }) {
  const [state, setState] = useState<'idle' | 'checking' | 'unreachable'>('idle');

  const reload = async () => {
    setState('checking');
    if (await canReload()) window.location.reload();
    else setState('unreachable');
  };

  return (
    <div role="alert" className="notice notice-error map-problem">
      <p>
        <strong>Couldn't load the map.</strong> {children}
      </p>
      {state === 'unreachable' && (
        <p>The app can't be reached right now. Try again when you're back online.</p>
      )}
      <button type="button" onClick={() => void reload()} disabled={state === 'checking'}>
        {state === 'checking' ? 'Reloading…' : 'Reload page'}
      </button>
    </div>
  );
}
