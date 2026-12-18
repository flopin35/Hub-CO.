import { useState, type FormEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { AuthLayout } from '../components/AuthLayout';
import { Field } from '../components/Field';
import { api } from '../lib/api';
import { friendlyError } from '../lib/errors';
import { useSession } from '../state/session';
import { TRIAL_DAYS } from '@shared/billing';

export default function CreateCompany() {
  const { profile, signOut } = useSession();
  const nav = useNavigate();
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const first = !profile?.companyIds?.length;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    setError(null);
    try {
      const { companyId, trial } = await api.createCompany({ name: name.trim() });
      // The free trial is once per person; later companies go straight to plans.
      nav(trial === false ? `/app/${companyId}/settings/billing` : `/app/${companyId}/c/general?welcome=1`, { replace: true });
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  return (
    <AuthLayout>
      <h1>{first ? `Hi ${profile?.displayName?.split(' ')[0] ?? 'there'}, name your company` : 'Add another company'}</h1>
      <p className="sub">
        This is the private space your team will share. You get {TRIAL_DAYS} days free, then pick a plan.
      </p>
      <form onSubmit={submit} noValidate>
        {error && (
          <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
            {error}
          </div>
        )}
        <Field label="Company name" hint="You can change this later.">
          {(p) => <input {...p} className="input" autoComplete="organization" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} autoFocus placeholder="e.g. Atlantic Freight Ltd" />}
        </Field>
        <div className="actions">
          <button className="btn btn-primary btn-lg btn-block" disabled={busy || !name.trim()}>
            {busy && <span className="spinner" />}
            {busy ? 'Setting up your private space…' : 'Create company'}
          </button>
        </div>
      </form>
      <div className="alert" style={{ marginTop: 22 }}>
        <span>
          Joining an existing team instead? Ask an admin for an invite link and open it on this device.
        </span>
      </div>
      <p className="alt">
        {first ? (
          <button type="button" className="btn btn-ghost btn-sm" onClick={() => signOut()}>
            Sign out
          </button>
        ) : (
          <Link to="/app">Back to my chats</Link>
        )}
      </p>
    </AuthLayout>
  );
}
