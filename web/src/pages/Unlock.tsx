import { useState, type FormEvent } from 'react';
import { AuthLayout } from '../components/AuthLayout';
import { Field, PasswordInput } from '../components/Field';
import { ConfirmDialog } from '../components/Dialog';
import { WrongPasswordError } from '../lib/crypto';
import { friendlyError } from '../lib/errors';
import { useSession } from '../state/session';

/**
 * Shown when the account is signed in but this device does not hold the
 * encryption key: after clearing browser data, or after a password reset.
 */
export function Unlock() {
  const { user, profile, unlock, replaceIdentity, signOut } = useSession();
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const setupIncomplete = !profile;

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      if (setupIncomplete) await replaceIdentity(password);
      else await unlock(password);
    } catch (err) {
      if (err instanceof WrongPasswordError) setMismatch(true);
      else setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function replace() {
    setBusy(true);
    setError(null);
    try {
      await replaceIdentity(password);
    } catch (err) {
      setError(friendlyError(err));
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <h1>{setupIncomplete ? 'Finish setting up' : 'Unlock your messages'}</h1>
      <p className="sub">
        {setupIncomplete
          ? 'Enter your password to create your encryption key.'
          : `Enter the password for ${user?.email} to open your encryption key on this device.`}
      </p>
      <form onSubmit={submit} noValidate>
        <input type="email" name="username" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
        {error && (
          <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
            {error}
          </div>
        )}
        {mismatch && (
          <div className="alert alert-warn" role="alert" style={{ marginBottom: 16, display: 'grid', gap: 10 }}>
            <strong>This password does not match your encryption key.</strong>
            <span>
              If you reset your password by email, your old key is locked with your old password. Try your previous password, or create a new key. Teammates will re-share your channels with
              the new key when they are next online.
            </span>
            <button type="button" className="btn btn-sm" onClick={() => setConfirm(true)} style={{ justifySelf: 'start' }}>
              Create a new key
            </button>
          </div>
        )}
        <Field label="Password">
          {(p) => <PasswordInput {...p} autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} autoFocus />}
        </Field>
        <div className="actions">
          <button className="btn btn-primary btn-lg btn-block" disabled={busy || !password}>
            {busy && <span className="spinner" />}
            {setupIncomplete ? 'Continue' : 'Unlock'}
          </button>
          <button type="button" className="btn btn-ghost btn-block" onClick={() => signOut()}>
            Sign out
          </button>
        </div>
      </form>
      {confirm && (
        <ConfirmDialog
          title="Create a new encryption key?"
          body={
            <p>
              Your current password must be correct. Messages stay safe, and you will see them again once a teammate who is online shares the channels with your new key. Direct messages with
              people who are offline may take longer to reappear.
            </p>
          }
          confirmLabel="Create new key"
          busy={busy}
          onConfirm={replace}
          onClose={() => setConfirm(false)}
        />
      )}
    </AuthLayout>
  );
}
