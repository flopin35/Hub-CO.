import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from './Logo';
import { Icon } from './Icon';
import { backendReady } from '../lib/firebase';

export function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="auth-page">
      <aside className="auth-aside" aria-hidden="true">
        <Link to="/" className="logo" tabIndex={-1}>
          <Logo />
        </Link>
        <div>
          <blockquote>Your company’s conversations, kept inside your company.</blockquote>
          <div className="points">
            <div>
              <Icon name="lock" />
              <span>Every message and file is encrypted on your device. We cannot read them, and neither can anyone else.</span>
            </div>
            <div>
              <Icon name="building" />
              <span>Each company gets its own walled-off space. No shared directories, no cross-company search.</span>
            </div>
            <div>
              <Icon name="users" />
              <span>Owners, admins, managers, members and guests, each with exactly the access they need.</span>
            </div>
          </div>
        </div>
        <small style={{ color: 'var(--side-muted)' }}>© {new Date().getFullYear()} Hub CO</small>
      </aside>
      <main className="auth-main" id="main">
        <div className="auth-box">
          <Link to="/" className="auth-mobile-logo logo" aria-label="Hub CO home">
            <Logo />
          </Link>
          {backendReady ? (
            children
          ) : (
            <div className="auth-soon">
              <h1>Sign-in opens soon</h1>
              <p>
                We’re finishing setting up Hub CO’s secure servers. Accounts, chat and the free trial will be ready here
                shortly.
              </p>
              <div className="auth-soon-actions">
                <Link className="btn btn-primary" to="/">
                  Back to home
                </Link>
                <Link className="btn" to="/download">
                  See how to install
                </Link>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
