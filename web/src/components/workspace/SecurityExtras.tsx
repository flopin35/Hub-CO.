import { EmailAuthProvider, reauthenticateWithCredential, sendEmailVerification, type MultiFactorInfo, type TotpSecret } from 'firebase/auth';
import QRCode from 'qrcode';
import { useEffect, useState, type FormEvent } from 'react';
import { friendlyError } from '../../lib/errors';
import { fmtAgo } from '../../lib/format';
import { CodeCancelled, finishTotp, removeTotp, startTotp, totpFactors, withCode } from '../../lib/mfa';
import { watchSessions, type SessionInfo } from '../../lib/sessions';
import { useSession } from '../../state/session';
import { Dialog } from '../Dialog';
import { Field, PasswordInput } from '../Field';
import { Icon } from '../Icon';
import { useToast } from '../Toast';

function Section({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="set-section">
      <div>
        <h2>{title}</h2>
        {desc && <p className="desc">{desc}</p>}
      </div>
      <div style={{ display: 'grid', gap: 12, alignContent: 'start' }}>{children}</div>
    </section>
  );
}

/** Asks for the account password, then runs the action with it. */
function PasswordDialog({
  title,
  description,
  confirm,
  danger,
  onRun,
  onClose,
}: {
  title: string;
  description: string;
  confirm: string;
  danger?: boolean;
  onRun: (password: string) => Promise<void>;
  onClose: () => void;
}) {
  const { user } = useSession();
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!pw) return;
    setBusy(true);
    setError(null);
    try {
      await onRun(pw);
      onClose();
    } catch (err) {
      if (!(err instanceof CodeCancelled)) setError(friendlyError(err));
      setBusy(false);
    }
  }

  return (
    <Dialog title={title} description={description} onClose={onClose}>
      <form onSubmit={submit} noValidate>
        <input type="email" name="username" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
        {error && (
          <div className="alert alert-error" role="alert" style={{ marginBottom: 12 }}>
            {error}
          </div>
        )}
        <Field label="Your password">{(p) => <PasswordInput {...p} autoComplete="current-password" value={pw} onChange={(e) => setPw(e.target.value)} />}</Field>
        <div className="row" style={{ display: 'flex', gap: 10, justifyContent: 'flex-end', marginTop: 12 }}>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} disabled={busy || !pw}>
            {busy && <span className="spinner" />}
            {confirm}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

export function SignedInDevices() {
  const { user, signOutOthers } = useSession();
  const toast = useToast();
  const [list, setList] = useState<SessionInfo[] | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => (user ? watchSessions(user.uid, setList) : undefined), [user]);

  const others = (list ?? []).filter((s) => !s.current);

  return (
    <Section title="Where you're signed in" desc="If you lost a phone or used a shared computer, sign out everywhere else. Those devices also forget your encryption key.">
      {list === null ? (
        <p className="hint" aria-busy="true">
          Loading…
        </p>
      ) : (
        <ul className="device-list">
          {list.map((s) => (
            <li key={s.id}>
              <Icon name={/Android|iPhone/.test(s.label) ? 'phone' : 'monitor'} size={20} />
              <span className="what">
                <span>{s.label}</span>
                <span className="hint">{s.current ? 'This device' : `Last used ${fmtAgo(s.lastSeen)}`}</span>
              </span>
            </li>
          ))}
          {!list.some((s) => s.current) && (
            <li>
              <Icon name="monitor" size={20} />
              <span className="what">
                <span>This device</span>
                <span className="hint">Active now</span>
              </span>
            </li>
          )}
        </ul>
      )}
      <div className="row">
        <button className="btn" onClick={() => setOpen(true)}>
          <Icon name="logout" size={16} /> Sign out all other devices
        </button>
        {list !== null && !others.length && <span className="hint">No other devices right now.</span>}
      </div>
      {open && (
        <PasswordDialog
          title="Sign out all other devices?"
          description="Every other phone, computer and browser is signed out within a minute and must sign in again. This device stays signed in."
          confirm="Sign out others"
          onRun={async (pw) => {
            await signOutOthers(pw);
            toast('Signed out on all other devices');
          }}
          onClose={() => setOpen(false)}
        />
      )}
    </Section>
  );
}

export function TwoStepLogin() {
  const { user } = useSession();
  const toast = useToast();
  const [factors, setFactors] = useState<MultiFactorInfo[]>(() => totpFactors(user));
  const [step, setStep] = useState<null | 'password' | 'scan' | 'remove'>(null);
  const [setup, setSetup] = useState<{ secret: TotpSecret; qr: string; key: string } | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setFactors(totpFactors(user)), [user]);
  const on = factors.length > 0;

  async function reauth(pw: string) {
    if (!user?.email) throw new Error('Your account has no email address.');
    const email = user.email;
    await withCode(() => reauthenticateWithCredential(user, EmailAuthProvider.credential(email, pw)));
  }

  async function begin(pw: string) {
    await reauth(pw);
    try {
      const { secret, uri, key } = await startTotp(user!);
      const qr = await QRCode.toDataURL(uri, { margin: 1, width: 220, errorCorrectionLevel: 'M' });
      setSetup({ secret, qr, key });
      setCode('');
      setError(null);
      setStep('scan');
    } catch (e) {
      const c = (e as { code?: string }).code ?? '';
      if (/operation-not-allowed|admin-restricted|unsupported/.test(c)) {
        throw new Error('Two-step login is not switched on for Hub CO yet. Ask the Hub CO team to turn it on.');
      }
      throw e;
    }
  }

  async function confirm(e: FormEvent) {
    e.preventDefault();
    if (!setup || !/^\d{6}$/.test(code)) return;
    setBusy(true);
    setError(null);
    try {
      await finishTotp(user!, setup.secret, code);
      setFactors(totpFactors(user));
      setStep(null);
      setSetup(null);
      toast('Two-step login is on');
    } catch (err) {
      setError((err as { code?: string }).code === 'auth/invalid-verification-code' ? 'That code did not work. Try the newest code in the app.' : friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Section
      title="Two-step login"
      desc="Ask for a 6-digit code from an authenticator app (such as Google Authenticator or Microsoft Authenticator) whenever you sign in on a new device."
    >
      <div className="row">
        {on ? (
          <>
            <span className="badge badge-green">On</span>
            <button className="btn btn-ghost" onClick={() => setStep('remove')}>
              Turn off
            </button>
          </>
        ) : !user?.emailVerified ? (
          <>
            <span className="hint">Confirm your email address first, using the link we sent when you signed up.</span>
            <button
              className="btn btn-sm"
              onClick={() =>
                user &&
                sendEmailVerification(user).then(
                  () => toast('Confirmation email sent'),
                  (e) => toast(friendlyError(e), { kind: 'error' }),
                )
              }
            >
              Send the link again
            </button>
          </>
        ) : (
          <button className="btn" onClick={() => setStep('password')}>
            <Icon name="key" size={16} /> Turn on two-step login
          </button>
        )}
      </div>

      {step === 'password' && (
        <PasswordDialog title="Turn on two-step login" description="First, confirm it's you." confirm="Continue" onRun={begin} onClose={() => setStep((s) => (s === 'password' ? null : s))} />
      )}
      {step === 'remove' && (
        <PasswordDialog
          title="Turn off two-step login?"
          description="Signing in will only need your password again."
          confirm="Turn off"
          danger
          onRun={async (pw) => {
            await reauth(pw);
            for (const f of factors) await removeTotp(user!, f);
            setFactors([]);
            toast('Two-step login is off');
          }}
          onClose={() => setStep(null)}
        />
      )}
      {step === 'scan' && setup && (
        <Dialog title="Scan this code" description="Open your authenticator app, add an account, and scan the code. Then enter the 6 digits it shows." onClose={() => setStep(null)}>
          <form onSubmit={confirm} noValidate className="totp-setup">
            <img src={setup.qr} width={220} height={220} alt="QR code for your authenticator app" />
            <details>
              <summary>Can't scan? Enter this key instead</summary>
              <code className="totp-key">{setup.key.replace(/(.{4})/g, '$1 ').trim()}</code>
            </details>
            {error && (
              <div className="alert alert-error" role="alert">
                {error}
              </div>
            )}
            <Field label="6-digit code">
              {(p) => (
                <input
                  {...p}
                  className="input code-input"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  value={code}
                  onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
                />
              )}
            </Field>
            <div className="row" style={{ display: 'flex', gap: 10, justifyContent: 'flex-end' }}>
              <button type="button" className="btn" onClick={() => setStep(null)}>
                Cancel
              </button>
              <button className="btn btn-primary" disabled={busy || code.length !== 6}>
                {busy && <span className="spinner" />}
                Turn on
              </button>
            </div>
          </form>
        </Dialog>
      )}
    </Section>
  );
}
