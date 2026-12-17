import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';

export default function NotFound() {
  return (
    <main className="center-page" id="main">
      <div style={{ textAlign: 'center', display: 'grid', gap: 16, justifyItems: 'center' }}>
        <Logo />
        <h1 style={{ font: '600 32px var(--serif)' }}>Page not found</h1>
        <p style={{ color: 'var(--muted)' }}>The link may be old, or the page has moved.</p>
        <Link className="btn btn-primary" to="/">
          Go home
        </Link>
      </div>
    </main>
  );
}
