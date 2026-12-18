import { sendPasswordResetEmail } from 'firebase/auth';
import { CodeCancelled } from '../lib/mfa';
import { useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AuthLayout } from '../components/AuthLayout';
import { Field, PasswordInput, StrengthMeter, strength } from '../components/Field';
import { auth } from '../lib/firebase';
import { friendlyError } from '../lib/errors';
import { useSession } from '../state/session';

function nextParam(params: URLSearchParams) {
  const n = params.get('next');
  return n ? `?next=${encodeURIComponent(n)}` : '';
}

export function SignIn() {
  const { signIn } = useSession();
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice] = useState(() => {
    const r = sessionStorage.getItem('hubco-signout-reason');
    sessionStorage.removeItem('hubco-signout-reason');
    return r === 'elsewhere' ? 'You were signed out because someone chose “Sign out all other devices” on your account. If that wasn’t you, change your password after signing in.' : null;
  });

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await signIn(email.trim(), password);
    } catch (err) {
      if (!(err instanceof CodeCancelled)) setError(friendlyError(err));
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <h1>Welcome back</h1>
      <p className="sub">Sign in to your company’s private chat.</p>
      <form onSubmit={submit} noValidate>
        {notice && !error && (
          <div className="alert alert-warn" role="status" style={{ marginBottom: 16 }}>
            {notice}
          </div>
        )}
        {error && (
          <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
            {error}
          </div>
        )}
        <Field label="Work email">
          {(p) => <input {...p} className="input" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus />}
        </Field>
        <Field label="Password">
          {(p) => <PasswordInput {...p} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />}
        </Field>
        <div style={{ marginTop: 8, textAlign: 'right' }}>
          <Link to={`/reset${email ? `?email=${encodeURIComponent(email)}` : ''}`} style={{ fontSize: 14 }}>
            Forgot password?
          </Link>
        </div>
        <div className="actions">
          <button className="btn btn-primary btn-lg btn-block" disabled={busy || !email || !password}>
            {busy && <span className="spinner" />}
            {busy ? 'Signing in…' : 'Sign in'}
          </button>
        </div>
      </form>
      <p className="alt">
        New to Hub CO? <Link to={`/signup${nextParam(params)}`}>Create an account</Link>
      </p>
    </AuthLayout>
  );
}

export function SignUp() {
  const { signUp } = useSession();
  const [params] = useSearchParams();
  const invited = params.get('next')?.startsWith('/invite/');
  const [name, setName] = useState('');
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [password, setPassword] = useState('');
  const [agree, setAgree] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const personal = [...name.trim().split(/\s+/), email.split('@')[0]];
  const pwOk = strength(password, personal).score >= 2;
  const emailOk = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  async function submit(e: FormEvent) {
    e.preventDefault();
    setTouched(true);
    if (!name.trim() || !emailOk || !pwOk || !agree) return;
    setBusy(true);
    setError(null);
    try {
      await signUp(name.trim(), email.trim(), password);
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <h1>{invited ? 'Join your team' : 'Start your 7-day free trial'}</h1>
      <p className="sub">{invited ? 'Create your account to accept the invite.' : 'No card needed. Set up your company in under a minute.'}</p>
      <form onSubmit={submit} noValidate>
        {error && (
          <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
            {error}
          </div>
        )}
        <Field label="Your name" error={touched && !name.trim() ? 'Enter your name.' : null}>
          {(p) => <input {...p} className="input" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus />}
        </Field>
        <Field label="Work email" error={touched && !emailOk ? 'Enter a valid email address.' : null}>
          {(p) => <input {...p} className="input" type="email" autoComplete="email" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} />}
        </Field>
        <Field
          label="Password"
          hint="At least 10 characters. This password also protects your encryption key, so keep it safe."
          error={touched && !pwOk ? 'Use 10 or more characters that are not a common password or your name. A few unrelated words work well.' : null}
        >
          {(p) => <PasswordInput {...p} autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} />}
        </Field>
        <div style={{ marginTop: 8 }}>
          <StrengthMeter password={password} personal={personal} />
        </div>
        <label style={{ display: 'flex', gap: 10, marginTop: 18, fontSize: 14, color: 'var(--ink-2)', alignItems: 'flex-start' }}>
          <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} style={{ marginTop: 3, accentColor: 'var(--green)', width: 16, height: 16 }} />
          <span>
            I agree to the{' '}
            <Link to="/terms" target="_blank">
              Terms
            </Link>{' '}
            and{' '}
            <Link to="/privacy" target="_blank">
              Privacy Policy
            </Link>
            .
          </span>
        </label>
        {touched && !agree && (
          <div className="field-error" role="alert" style={{ marginTop: 6 }}>
            Please accept the terms to continue.
          </div>
        )}
        <div className="actions">
          <button className="btn btn-primary btn-lg btn-block" disabled={busy}>
            {busy && <span className="spinner" />}
            {busy ? 'Creating your secure account…' : 'Create account'}
          </button>
        </div>
      </form>
      <p className="alt">
        Already have an account? <Link to={`/signin${nextParam(params)}`}>Sign in</Link>
      </p>
    </AuthLayout>
  );
}

export function ResetPassword() {
  const [params] = useSearchParams();
  const [email, setEmail] = useState(params.get('email') ?? '');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await sendPasswordResetEmail(auth, email.trim());
      setSent(true);
    } catch (err) {
      // Do not reveal whether an account exists.
      if ((err as { code?: string }).code === 'auth/user-not-found') setSent(true);
      else setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <h1>Reset your password</h1>
      {sent ? (
        <>
          <div className="alert alert-ok" role="status" style={{ marginTop: 16 }}>
            If an account exists for {email}, a reset link is on its way.
          </div>
          <p className="hint" style={{ marginTop: 16 }}>
            Because messages are end-to-end encrypted, a reset creates a new encryption key. Teammates’ devices share your channels with your new key automatically the next time they are online.
          </p>
          <p className="alt">
            <Link to="/signin">Back to sign in</Link>
          </p>
        </>
      ) : (
        <>
          <p className="sub">We’ll email you a link to choose a new password.</p>
          <form onSubmit={submit} noValidate>
            {error && (
              <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
                {error}
              </div>
            )}
            <Field label="Work email">
              {(p) => <input {...p} className="input" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}
            </Field>
            <div className="actions">
              <button className="btn btn-primary btn-lg btn-block" disabled={busy || !email}>
                {busy && <span className="spinner" />}
                Send reset link
              </button>
            </div>
          </form>
          <p className="alt">
            <Link to="/signin">Back to sign in</Link>
          </p>
        </>
      )}
    </AuthLayout>
  );
}
