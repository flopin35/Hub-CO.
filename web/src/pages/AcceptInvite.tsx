import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AuthLayout } from '../components/AuthLayout';
import { Boot } from '../components/Boot';
import { api } from '../lib/api';
import { friendlyError } from '../lib/errors';
import { useSession } from '../state/session';
import { Unlock } from './Unlock';
import { ROLE_HELP, ROLE_LABEL, type Role } from '@shared/roles';

export default function AcceptInvite() {
  const { code = '' } = useParams();
  const { status, user, signOut } = useSession();
  const nav = useNavigate();
  const [preview, setPreview] = useState<{ companyName: string; role: Role; invitedBy: string | null; email: string | null } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api
      .previewInvite({ code })
      .then(setPreview)
      .catch((e) => setError(friendlyError(e)));
  }, [code]);

  async function accept() {
    setBusy(true);
    setError(null);
    try {
      const { companyId } = await api.acceptInvite({ code });
      nav(`/app/${companyId}?welcome=1`, { replace: true });
    } catch (e) {
      setError(friendlyError(e));
      setBusy(false);
    }
  }

  if (status === 'loading' || (!preview && !error)) return <Boot />;
  if (status === 'needsUnlock') return <Unlock />;

  const next = encodeURIComponent(`/invite/${code}`);
  const emailQ = preview?.email ? `&email=${encodeURIComponent(preview.email)}` : '';
  const wrongUser = preview?.email && user?.email && user.email.toLowerCase() !== preview.email;

  return (
    <AuthLayout>
      {error && !preview ? (
        <>
          <h1>Invite unavailable</h1>
          <div className="alert alert-error" role="alert" style={{ marginTop: 16 }}>
            {error}
          </div>
          <p className="alt">
            <Link to="/">Go to Hub CO</Link>
          </p>
        </>
      ) : preview ? (
        <>
          <p className="hint" style={{ marginBottom: 6 }}>
            {preview.invitedBy ? `${preview.invitedBy} invited you to` : 'You are invited to'}
          </p>
          <h1>{preview.companyName}</h1>
          <p className="sub">
            You’ll join as <strong>{ROLE_LABEL[preview.role]}</strong>. {ROLE_HELP[preview.role]}
          </p>
          {error && (
            <div className="alert alert-error" role="alert" style={{ marginBottom: 16 }}>
              {error}
            </div>
          )}
          {status === 'signedOut' ? (
            <div className="actions">
              <Link className="btn btn-primary btn-lg btn-block" to={`/signup?next=${next}${emailQ}`}>
                Create account and join
              </Link>
              <Link className="btn btn-lg btn-block" to={`/signin?next=${next}${emailQ}`}>
                I already have an account
              </Link>
            </div>
          ) : wrongUser ? (
            <div className="actions">
              <div className="alert alert-warn">
                This invite is for {preview.email}, but you are signed in as {user?.email}.
              </div>
              <button className="btn btn-lg btn-block" onClick={() => signOut()}>
                Sign out and switch account
              </button>
            </div>
          ) : (
            <div className="actions">
              <button className="btn btn-primary btn-lg btn-block" onClick={accept} disabled={busy}>
                {busy && <span className="spinner" />}
                Join {preview.companyName}
              </button>
              <p className="hint" style={{ textAlign: 'center' }}>
                Signed in as {user?.email}
              </p>
            </div>
          )}
        </>
      ) : null}
    </AuthLayout>
  );
}
