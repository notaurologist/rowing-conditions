import { Component, type ErrorInfo, type ReactNode } from 'react';

interface Props {
  children: ReactNode;
  /** Shown instead of the full-page message, for a boundary around one part of the page. */
  fallback?: ReactNode;
}

interface State {
  error: Error | null;
}

// A render error shows a message instead of a blank page. At the root that is a page with a
// reload button; saved data is in localStorage, so reloading keeps it. Around a map it is the
// fallback, so the rest of the page keeps working.
export class ErrorBoundary extends Component<Props, State> {
  override state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Render error', error, info.componentStack);
  }

  override render() {
    if (!this.state.error) return this.props.children;
    if (this.props.fallback !== undefined) return this.props.fallback;
    return (
      <main className="page">
        <h1>Something went wrong</h1>
        <p>The page hit an error and stopped. Your saved locations and rule sets are kept.</p>
        <pre className="error-detail">{this.state.error.message}</pre>
        <button type="button" onClick={() => window.location.reload()}>
          Reload
        </button>
      </main>
    );
  }
}
