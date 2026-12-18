import { Component, type ErrorInfo, type ReactNode } from 'react';

const RELOAD_KEY = 'hubco:chunk-reload';

/** After a new release, an open tab can ask for files that no longer exist. */
function isStaleChunk(e: unknown) {
  const msg = String((e as Error)?.message ?? e);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch/i.test(msg);
}

/**
 * Catches a crash anywhere below it and shows a way out, instead of a blank
 * page. A missing file after an update is fixed by reloading once, quietly.
 */
export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('Hub CO crashed', error, info.componentStack);
    if (isStaleChunk(error) && !sessionStorage.getItem(RELOAD_KEY)) {
      sessionStorage.setItem(RELOAD_KEY, '1');
      location.reload();
    }
  }

  componentDidMount() {
    // A successful start clears the one-reload guard for the next update.
    setTimeout(() => sessionStorage.removeItem(RELOAD_KEY), 10_000);
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <main className="crash" role="alert">
        <h1>Something went wrong</h1>
        <p>Hub CO hit an unexpected problem on this screen. Your messages are safe. Reloading usually fixes it.</p>
        <div className="crash-actions">
          <button className="btn btn-primary" onClick={() => location.reload()}>
            Reload
          </button>
          <a className="btn" href="/app">
            Go to my chats
          </a>
        </div>
      </main>
    );
  }
}
