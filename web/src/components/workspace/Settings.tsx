import { collection, doc, onSnapshot, orderBy, query, updateDoc, where } from 'firebase/firestore';
import { AuditLog } from './AuditLog';
import { SignedInDevices, TwoStepLogin } from './SecurityExtras';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, NavLink, Navigate, Route, Routes, useNavigate } from 'react-router-dom';
import { ROLE_HELP, ROLE_LABEL, ROLE_RANK, assignableRoles, outranks, type Role } from '@shared/roles';
import { api } from '../../lib/api';
import { db } from '../../lib/firebase';
import { friendlyError } from '../../lib/errors';
import { fmtAgo, fmtDate } from '../../lib/format';
import { PLAY_URL } from '../../lib/install';
import { disablePush, enablePush, pushConfigured, pushSupported } from '../../lib/push';
import { getTheme, setTheme, type Theme } from '../../lib/theme';
import { KeyMismatchError, useSession } from '../../state/session';
import { useCan, useWorkspace } from '../../state/workspace';
import { Avatar } from '../Avatar';
import { ConfirmDialog, Dialog } from '../Dialog';
import { Field, PasswordInput, StrengthMeter, strength } from '../Field';
import { Icon } from '../Icon';
import { useToast } from '../Toast';
import { Fingerprint } from './ChannelPanel';
import { InviteDialog } from './InviteDialog';
import { Billing } from './Billing';

export function Settings() {
  const ws = useWorkspace();
  const can = useCan();
  const base = `/app/${ws.companyId}/settings`;
  return (
    <main className="main" id="main">
      <header className="topbar">
        <Link to={`/app/${ws.companyId}`} className="icon-btn back" aria-label="Back to channels">
          <Icon name="back" />
        </Link>
        <div className="title">
          <h1>Settings</h1>
          <div className="topic">{ws.company?.name}</div>
        </div>
      </header>
      <div className="settings">
        <div className="settings-inner">
          <nav className="tabs" aria-label="Settings sections">
            <NavLink to={`${base}/profile`}>Profile</NavLink>
            <NavLink to={`${base}/security`}>Security</NavLink>
            <NavLink to={`${base}/members`}>Members</NavLink>
            {can('company.edit') && <NavLink to={`${base}/company`}>Company</NavLink>}
            {can('billing.manage') && <NavLink to={`${base}/billing`}>Plan and billing</NavLink>}
            {can('company.edit') && <NavLink to={`${base}/log`}>Security log</NavLink>}
            <NavLink to={`${base}/account`}>Account</NavLink>
          </nav>
          <Routes>
            <Route index element={<Navigate to="profile" replace />} />
            <Route path="profile" element={<Profile />} />
            <Route path="security" element={<Security />} />
            <Route path="members" element={<Members />} />
            <Route path="company" element={can('company.edit') ? <CompanySettings /> : <Navigate to="../profile" replace />} />
            <Route path="billing" element={can('billing.manage') ? <Billing /> : <Navigate to="../profile" replace />} />
            <Route path="log" element={can('company.edit') ? <AuditLog /> : <Navigate to="../profile" replace />} />
            <Route path="account" element={<Account />} />
          </Routes>
        </div>
      </div>
    </main>
  );
}

function Section({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <section className="set-section">
      <div>
        <h2>{title}</h2>
        {desc && <p className="desc">{desc}</p>}
      </div>
      <div>{children}</div>
    </section>
  );
}

function Profile() {
  const ws = useWorkspace();
  const { updateName, user } = useSession();
  const toast = useToast();
  const me = ws.me!;
  const [name, setName] = useState(me.displayName);
  const [title, setTitle] = useState(me.title ?? '');
  const [busy, setBusy] = useState(false);
  const [theme, setThemeState] = useState<Theme>(getTheme());
  const [push, setPush] = useState(() => pushSupported() && Notification.permission === 'granted' && localStorage.getItem('hubco-push') !== 'off');

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) return;
    setBusy(true);
    try {
      if (name.trim() !== me.displayName) await updateName(name.trim());
      if (title.trim() !== (me.title ?? '')) await updateDoc(doc(db, 'companies', ws.companyId, 'members', me.uid), { title: title.trim() });
      toast('Profile saved');
    } catch (err) {
      toast(friendlyError(err), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function togglePush(on: boolean) {
    try {
      if (on) {
        const ok = await enablePush(user!.uid);
        if (!ok) {
          toast(Notification.permission === 'denied' ? 'Notifications are blocked in your browser settings.' : 'Notifications could not be turned on.', { kind: 'error' });
          return;
        }
        localStorage.removeItem('hubco-push');
      } else {
        await disablePush(user!.uid);
        localStorage.setItem('hubco-push', 'off');
      }
      setPush(on);
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
    }
  }

  return (
    <>
      <Section title="Your profile" desc="How teammates see you in this company.">
        <form onSubmit={save}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', marginBottom: 18 }}>
            <Avatar id={me.uid} name={name || me.displayName} size={56} />
            <div>
              <div style={{ fontWeight: 600 }}>{name || me.displayName}</div>
              <div className="hint">
                {user?.email} · {ROLE_LABEL[me.role]}
              </div>
            </div>
          </div>
          <Field label="Display name">{(p) => <input {...p} className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />}</Field>
          <Field label="Job title (optional)">{(p) => <input {...p} className="input" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={80} placeholder="e.g. Operations lead" />}</Field>
          <div className="row">
            <button className="btn btn-primary" disabled={busy || !name.trim()}>
              {busy && <span className="spinner" />}
              Save profile
            </button>
          </div>
        </form>
      </Section>
      <Section title="Appearance">
        <div className="seg" role="radiogroup" aria-label="Theme">
          {(['system', 'light', 'dark'] as Theme[]).map((t) => (
            <label key={t}>
              <input
                type="radio"
                name="theme"
                checked={theme === t}
                onChange={() => {
                  setTheme(t);
                  setThemeState(t);
                }}
              />
              <span className="t">{t === 'system' ? 'Match device' : t === 'light' ? 'Light' : 'Dark'}</span>
            </label>
          ))}
        </div>
      </Section>
      <Section title="Notifications" desc="Alerts say who wrote and where. They never include message text, because the server cannot read it.">
        {pushSupported() ? (
          <label style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
            <input type="checkbox" checked={push} onChange={(e) => togglePush(e.target.checked)} style={{ width: 18, height: 18, accentColor: 'var(--green)' }} />
            Notify me on this device about new messages
          </label>
        ) : (
          <p className="hint">
            {!pushConfigured
              ? 'Notifications are not switched on for Hub CO yet.'
              : `Notifications are not available in this browser. ${PLAY_URL ? 'Install Hub CO from Google Play or add it' : 'Add Hub CO'} to your home screen to get them.`}
          </p>
        )}
      </Section>
    </>
  );
}

function Security() {
  const { identity, changePassword, user, profile } = useSession();
  const personal = [...(profile?.displayName ?? '').split(/\s+/), (user?.email ?? '').split('@')[0]];
  const toast = useToast();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (strength(next, personal).score < 2) return setError('Choose a stronger new password: 10 or more characters, not a common word or your name.');
    setBusy(true);
    setError(null);
    try {
      await changePassword(current, next);
      setCurrent('');
      setNext('');
      toast('Password changed. Your encryption key is now protected by the new password.');
    } catch (err) {
      setError(err instanceof KeyMismatchError ? err.message : friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Section title="End-to-end encryption" desc="Your messages are encrypted on this device before they leave it.">
        <div style={{ display: 'grid', gap: 12 }}>
          <div className="alert alert-ok">
            <Icon name="shield" size={18} />
            <span>
              Your private key is stored on your devices and, for signing in elsewhere, on our servers locked with your password. Hub CO staff cannot unlock it.
            </span>
          </div>
          <div className="label">Your safety number</div>
          <Fingerprint value={identity!.fingerprint} />
          <p className="hint">If a teammate wants to be sure they are talking to you, they can compare this number with the one shown in your direct messages.</p>
        </div>
      </Section>
      <TwoStepLogin />
      <SignedInDevices />
      <Section title="Change password" desc="Your encryption key is re-locked with the new password. Nothing is lost.">
        <form onSubmit={submit} noValidate>
          <input type="email" name="username" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
          {error && (
            <div className="alert alert-error" role="alert" style={{ marginBottom: 12 }}>
              {error}
            </div>
          )}
          <input type="email" autoComplete="username" value={user?.email ?? ''} readOnly hidden />
          <Field label="Current password">{(p) => <PasswordInput {...p} autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />}</Field>
          <Field label="New password">{(p) => <PasswordInput {...p} autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />}</Field>
          <div style={{ marginTop: 8 }}>
            <StrengthMeter password={next} personal={personal} />
          </div>
          <div className="row">
            <button className="btn btn-primary" disabled={busy || !current || !next}>
              {busy && <span className="spinner" />}
              Change password
            </button>
          </div>
        </form>
      </Section>
    </>
  );
}

interface Invite {
  id: string;
  role: Role;
  email: string | null;
  uses: number;
  maxUses: number;
  expiresAt: number;
  createdBy: string;
}

function Members() {
  const ws = useWorkspace();
  const can = useCan();
  const { user } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [invites, setInvites] = useState<Invite[]>([]);
  const [q, setQ] = useState('');
  const [pending, setPending] = useState<null | { kind: 'remove' | 'owner'; uid: string } | { kind: 'role'; uid: string; role: Role }>(null);
  const [busy, setBusy] = useState(false);
  const myRole = ws.role!;
  const uid = user!.uid;

  useEffect(() => {
    if (!can('members.invite')) return;
    return onSnapshot(
      query(collection(db, 'companies', ws.companyId, 'invites'), where('revoked', '==', false), orderBy('createdAt', 'desc')),
      (snap) =>
        setInvites(
          snap.docs
            .map((d) => {
              const x = d.data();
              return { id: d.id, role: x.role, email: x.email, uses: x.uses, maxUses: x.maxUses, expiresAt: x.expiresAt?.toMillis?.() ?? 0, createdBy: x.createdBy };
            })
            .filter((i) => i.expiresAt > Date.now() && i.uses < i.maxUses),
        ),
      () => undefined,
    );
  }, [ws.companyId, can]);

  const list = [...ws.members.values()]
    .filter((m) => !q || m.displayName.toLowerCase().includes(q.toLowerCase()) || m.email.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => ROLE_RANK[b.role] - ROLE_RANK[a.role] || a.displayName.localeCompare(b.displayName));

  async function run(fn: () => Promise<unknown>, msg: string) {
    setBusy(true);
    try {
      await fn();
      toast(msg);
      setPending(null);
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  const target = pending ? ws.members.get(pending.uid) : null;

  return (
    <>
      <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', alignItems: 'center', marginBottom: 16 }}>
        <input className="input" style={{ flex: 1, minWidth: 200 }} placeholder="Search members" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search members" />
        {can('members.invite') && (
          <button className="btn btn-primary" onClick={() => setInviteOpen(true)}>
            <Icon name="plus" size={16} /> Invite people
          </button>
        )}
      </div>
      <table className="table stack">
        <thead>
          <tr>
            <th>Member</th>
            <th className="hide-sm">Activity</th>
            <th>Role</th>
            <th>
              <span className="sr-only">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {list.map((m) => {
            const editable = m.uid !== uid && can('members.changeRole') && outranks(myRole, m.role);
            const options = assignableRoles(myRole);
            return (
              <tr key={m.uid}>
                <td>
                  <div className="member-cell">
                    <Avatar id={m.uid} name={m.displayName} online={ws.isOnline(m.uid)} />
                    <div style={{ minWidth: 0 }}>
                      <div className="n">
                        {m.displayName}
                        {m.uid === uid && ' (you)'}
                      </div>
                      <div className="s">{m.email}</div>
                    </div>
                  </div>
                </td>
                <td className="hide-sm hint">{fmtAgo(m.lastActive)}</td>
                <td>
                  {editable ? (
                    <select
                      className="select select-sm"
                      value={m.role}
                      aria-label={`Role for ${m.displayName}`}
                      onChange={(e) => setPending({ kind: 'role', uid: m.uid, role: e.target.value as Role })}
                    >
                      {[m.role, ...options.filter((r) => r !== m.role)].map((r) => (
                        <option key={r} value={r}>
                          {ROLE_LABEL[r]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className={`badge ${m.role === 'owner' ? 'badge-ember' : ''}`}>{ROLE_LABEL[m.role]}</span>
                  )}
                </td>
                <td style={{ textAlign: 'right', whiteSpace: 'nowrap' }}>
                  {m.uid !== uid && (
                    <button className="icon-btn" aria-label={`Message ${m.displayName}`} title="Message" onClick={async () => nav(`/app/${ws.companyId}/c/${await ws.openDm(m.uid)}`)}>
                      <Icon name="message" />
                    </button>
                  )}
                  {myRole === 'owner' && m.uid !== uid && (
                    <button className="icon-btn" aria-label={`Make ${m.displayName} the owner`} title="Hand over ownership" onClick={() => setPending({ kind: 'owner', uid: m.uid })}>
                      <Icon name="key" />
                    </button>
                  )}
                  {m.uid !== uid && can('members.remove') && outranks(myRole, m.role) && (
                    <button className="icon-btn" aria-label={`Remove ${m.displayName} from the company`} title="Remove from company" onClick={() => setPending({ kind: 'remove', uid: m.uid })}>
                      <Icon name="trash" />
                    </button>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {can('members.invite') && (
        <section style={{ marginTop: 32 }}>
          <h2 style={{ fontSize: 15.5, marginBottom: 10 }}>Open invite links</h2>
          {invites.length ? (
            <table className="table">
              <tbody>
                {invites.map((i) => (
                  <tr key={i.id}>
                    <td>
                      <div style={{ fontWeight: 500 }}>{i.email ?? 'Anyone with the link'}</div>
                      <div className="hint">
                        {ROLE_LABEL[i.role]} · used {i.uses} of {i.maxUses} · expires {fmtDate(i.expiresAt)}
                      </div>
                    </td>
                    <td style={{ textAlign: 'right' }}>
                      <button className="btn btn-sm btn-danger" onClick={() => run(() => api.revokeInvite({ companyId: ws.companyId, inviteId: i.id }), 'Invite cancelled')}>
                        Cancel
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="hint">No open invites.</p>
          )}
        </section>
      )}

      <section style={{ marginTop: 32 }}>
        <h2 style={{ fontSize: 15.5, marginBottom: 10 }}>What each role can do</h2>
        <div style={{ display: 'grid', gap: 8 }}>
          {(['owner', 'admin', 'manager', 'member', 'guest'] as Role[]).map((r) => (
            <div key={r} style={{ display: 'flex', gap: 12, fontSize: 14 }}>
              <span className="badge" style={{ minWidth: 76, justifyContent: 'center' }}>
                {ROLE_LABEL[r]}
              </span>
              <span style={{ color: 'var(--ink-2)' }}>{ROLE_HELP[r]}</span>
            </div>
          ))}
        </div>
      </section>

      {inviteOpen && <InviteDialog onClose={() => setInviteOpen(false)} />}
      {pending?.kind === 'role' && target && (
        <ConfirmDialog
          title={`Make ${target.displayName} ${ROLE_LABEL[pending.role].toLowerCase() === 'admin' ? 'an' : 'a'} ${ROLE_LABEL[pending.role]}?`}
          body={<p>{ROLE_HELP[pending.role]}</p>}
          confirmLabel="Change role"
          busy={busy}
          onConfirm={() => run(() => api.changeRole({ companyId: ws.companyId, uid: pending.uid, role: pending.role }), 'Role updated')}
          onClose={() => setPending(null)}
        />
      )}
      {pending?.kind === 'owner' && target && (
        <ConfirmDialog
          title={`Hand over ownership to ${target.displayName}?`}
          body={<p>They will control billing and can delete the company. You will become an admin. Only the new owner can undo this.</p>}
          confirmLabel="Transfer ownership"
          danger
          busy={busy}
          onConfirm={() => run(() => api.changeRole({ companyId: ws.companyId, uid: pending.uid, role: 'owner' }), 'Ownership transferred')}
          onClose={() => setPending(null)}
        />
      )}
      {pending?.kind === 'remove' && target && (
        <ConfirmDialog
          title={`Remove ${target.displayName}?`}
          body={<p>They lose access to {ws.company?.name} right away. Keys for the channels they were in are rotated, so they cannot read anything sent after they leave.</p>}
          confirmLabel="Remove from company"
          danger
          busy={busy}
          onConfirm={() => run(() => api.removeMember({ companyId: ws.companyId, uid: pending.uid }), `${target.displayName} was removed`)}
          onClose={() => setPending(null)}
        />
      )}
    </>
  );
}

function CompanySettings() {
  const ws = useWorkspace();
  const toast = useToast();
  const nav = useNavigate();
  const [name, setName] = useState(ws.company!.name);
  const [busy, setBusy] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [confirmText, setConfirmText] = useState('');

  async function rename(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await api.renameCompany({ companyId: ws.companyId, name: name.trim() });
      toast('Company renamed');
    } catch (err) {
      toast(friendlyError(err), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  async function destroy() {
    setBusy(true);
    try {
      await api.deleteCompany({ companyId: ws.companyId });
      nav('/app', { replace: true });
    } catch (err) {
      toast(friendlyError(err), { kind: 'error' });
      setBusy(false);
    }
  }

  return (
    <>
      <Section title="Company name">
        <form onSubmit={rename}>
          <Field label="Name">{(p) => <input {...p} className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />}</Field>
          <div className="row">
            <button className="btn btn-primary" disabled={busy || !name.trim() || name.trim() === ws.company!.name}>
              Save
            </button>
          </div>
        </form>
      </Section>
      {ws.role === 'owner' && (
        <Section title="Delete company" desc="Permanently deletes every channel, message and file, and cancels the subscription.">
          <button className="btn btn-danger" onClick={() => setDeleting(true)}>
            <Icon name="trash" size={16} /> Delete {ws.company!.name}
          </button>
        </Section>
      )}
      {deleting && (
        <Dialog
          title="Delete this company for everyone?"
          onClose={() => setDeleting(false)}
          footer={
            <>
              <button className="btn" onClick={() => setDeleting(false)}>
                Cancel
              </button>
              <button className="btn btn-danger" onClick={destroy} disabled={busy || confirmText !== ws.company!.name}>
                {busy && <span className="spinner" />}
                Delete forever
              </button>
            </>
          }
        >
          <p style={{ marginBottom: 14 }}>
            All {ws.members.size} members lose access and every message and file is deleted. This cannot be undone.
          </p>
          <Field label={`Type “${ws.company!.name}” to confirm`}>{(p) => <input {...p} className="input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} />}</Field>
        </Dialog>
      )}
    </>
  );
}

function Account() {
  const ws = useWorkspace();
  const { signOut, user } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const [confirm, setConfirm] = useState<null | 'leave' | 'delete'>(null);
  const [busy, setBusy] = useState(false);

  async function run(fn: () => Promise<unknown>, after: () => void) {
    setBusy(true);
    try {
      await fn();
      after();
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
      setBusy(false);
      setConfirm(null);
    }
  }

  return (
    <>
      <Section title="Sign out" desc="Signs you out on this device and removes the encryption key stored here.">
        <button className="btn" onClick={() => signOut()}>
          <Icon name="logout" size={16} /> Sign out
        </button>
      </Section>
      <Section title={`Leave ${ws.company?.name}`} desc={ws.role === 'owner' ? 'Hand over ownership under Members before you leave.' : 'You will need a new invite to come back.'}>
        <button className="btn btn-danger" disabled={ws.role === 'owner'} onClick={() => setConfirm('leave')}>
          <Icon name="door" size={16} /> Leave company
        </button>
      </Section>
      <Section title="Delete account" desc={`Deletes your Hub CO account (${user?.email}), your keys and your memberships. Messages you sent stay in conversations but show as from a former member.`}>
        <button className="btn btn-danger" onClick={() => setConfirm('delete')}>
          <Icon name="trash" size={16} /> Delete my account
        </button>
      </Section>
      {confirm === 'leave' && (
        <ConfirmDialog
          title={`Leave ${ws.company?.name}?`}
          body={<p>You lose access to all of its channels and messages right away.</p>}
          confirmLabel="Leave company"
          danger
          busy={busy}
          onConfirm={() => run(() => api.removeMember({ companyId: ws.companyId, uid: user!.uid }), () => nav('/app', { replace: true }))}
          onClose={() => setConfirm(null)}
        />
      )}
      {confirm === 'delete' && (
        <ConfirmDialog
          title="Delete your account permanently?"
          body={<p>This cannot be undone. If you own a company with other members, hand over ownership first. If you are its only member, the company is deleted too.</p>}
          confirmLabel="Delete account"
          danger
          busy={busy}
          onConfirm={() =>
            run(
              () => api.deleteAccount({}),
              () => {
                void signOut();
                nav('/', { replace: true });
              },
            )
          }
          onClose={() => setConfirm(null)}
        />
      )}
    </>
  );
}
