import { Component, type ErrorInfo, type ReactNode } from 'react';
import { clearStaleGuardSoon, isStaleChunk, recoverFromStaleBuild } from '../lib/staleBuild';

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
    if (isStaleChunk(error)) void recoverFromStaleBuild();
  }

  componentDidMount() {
    clearStaleGuardSoon();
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
