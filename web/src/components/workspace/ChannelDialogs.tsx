import { useMemo, useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ROLE_LABEL } from '@shared/roles';
import { useSession } from '../../state/session';
import { useCan, useWorkspace } from '../../state/workspace';
import { friendlyError } from '../../lib/errors';
import { Dialog } from '../Dialog';
import { Field } from '../Field';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';

function slug(s: string) {
  return s
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function NewChannelDialog({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const can = useCan();
  const { user } = useSession();
  const nav = useNavigate();
  const canPublic = can('channels.createPublic');
  const [name, setName] = useState('');
  const [topic, setTopic] = useState('');
  const [kind, setKind] = useState<'public' | 'private'>(canPublic ? 'public' : 'private');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const clean = slug(name);
  const taken = ws.channels.some((c) => c.kind !== 'dm' && c.name === clean);

  const others = useMemo(
    () => [...ws.members.values()].filter((m) => m.uid !== user!.uid && (!q || m.displayName.toLowerCase().includes(q.toLowerCase()))).sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [ws.members, user, q],
  );

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!clean || taken) return;
    setBusy(true);
    setError(null);
    try {
      const members = kind === 'public' ? [] : [...picked];
      const id = await ws.createChannel({ name: clean, topic: topic.trim(), kind, memberIds: members });
      onClose();
      nav(`/app/${ws.companyId}/c/${id}`);
    } catch (err) {
      setError(friendlyError(err));
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Create a channel"
      description="Channels keep conversations about one topic in one place."
      onClose={onClose}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" form="new-channel" className="btn btn-primary" disabled={busy || !clean || taken}>
            {busy && <span className="spinner" />}
            Create channel
          </button>
        </>
      }
    >
      <form id="new-channel" onSubmit={submit} noValidate>
        {error && (
          <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
            {error}
          </div>
        )}
        <Field label="Name" hint={clean && clean !== name ? `Will be shown as #${clean}` : 'Lowercase, no spaces. For example: sales-team'} error={taken ? 'A channel with that name already exists.' : null}>
          {(p) => <input {...p} className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} placeholder="e.g. operations" autoFocus />}
        </Field>
        <Field label="Topic (optional)">
          {(p) => <input {...p} className="input" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={250} placeholder="What is this channel about?" />}
        </Field>
        <fieldset style={{ border: 0, padding: 0, margin: '16px 0 0' }}>
          <legend className="label" style={{ marginBottom: 8 }}>
            Who can join
          </legend>
          <div className="seg">
            <label aria-disabled={!canPublic} style={!canPublic ? { opacity: 0.55, cursor: 'not-allowed' } : undefined}>
              <input type="radio" name="kind" checked={kind === 'public'} onChange={() => setKind('public')} disabled={!canPublic} />
              <span>
                <div className="t"># Open to the company</div>
                <div className="d">{canPublic ? 'Members can find and join it. Guests cannot.' : 'Managers and above can create these.'}</div>
              </span>
            </label>
            <label>
              <input type="radio" name="kind" checked={kind === 'private'} onChange={() => setKind('private')} />
              <span>
                <div className="t">
                  <Icon name="lock" size={13} className="inline" /> Private
                </div>
                <div className="d">Only people you add can see it.</div>
              </span>
            </label>
          </div>
        </fieldset>
        {kind === 'private' && (
          <div style={{ marginTop: 16 }}>
            <div className="label">Add people {picked.size > 0 && <span className="badge">{picked.size} selected</span>}</div>
            <input className="input" style={{ marginTop: 8 }} placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" />
            <div className="pick-list">
              {others.map((m) => (
                <label key={m.uid}>
                  <input
                    type="checkbox"
                    checked={picked.has(m.uid)}
                    onChange={(e) => {
                      const next = new Set(picked);
                      if (e.target.checked) next.add(m.uid);
                      else next.delete(m.uid);
                      setPicked(next);
                    }}
                  />
                  <Avatar id={m.uid} name={m.displayName} />
                  <span style={{ flex: 1 }}>{m.displayName}</span>
                  <span className="hint">{ROLE_LABEL[m.role]}</span>
                </label>
              ))}
              {!others.length && <p className="hint" style={{ padding: 12 }}>No one else is here yet. Invite people first.</p>}
            </div>
          </div>
        )}
      </form>
    </Dialog>
  );
}

export function BrowseChannelsDialog({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const { user } = useSession();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const list = ws.channels
    .filter((c) => c.kind === 'public' && (!q || c.name.includes(q.toLowerCase())))
    .sort((a, b) => a.name.localeCompare(b.name));

  async function go(id: string, joined: boolean) {
    if (!joined) {
      setBusy(id);
      try {
        await ws.joinChannel(id);
      } finally {
        setBusy(null);
      }
    }
    onClose();
    nav(`/app/${ws.companyId}/c/${id}`);
  }

  return (
    <Dialog title="Browse channels" description="Open channels in your company." onClose={onClose}>
      <input className="input" placeholder="Search channels" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search channels" autoFocus />
      <div className="pick-list" style={{ maxHeight: 380 }}>
        {list.map((c) => {
          const joined = c.memberIds.includes(user!.uid);
          return (
            <button key={c.id} onClick={() => go(c.id, joined)} disabled={busy === c.id}>
              <span style={{ color: 'var(--muted)', width: 18, textAlign: 'center' }}>#</span>
              <span style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 500 }}>{c.name}</div>
                <div className="hint" style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {c.memberIds.length} {c.memberIds.length === 1 ? 'member' : 'members'}
                  {c.topic ? ` · ${c.topic}` : ''}
                </div>
              </span>
              {joined ? <span className="badge badge-green">Joined</span> : <span className="btn btn-sm">{busy === c.id ? <span className="spinner" /> : 'Join'}</span>}
            </button>
          );
        })}
        {!list.length && <p className="hint" style={{ padding: 14 }}>No channels match.</p>}
      </div>
    </Dialog>
  );
}

export function NewDmDialog({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const { user } = useSession();
  const nav = useNavigate();
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const people = [...ws.members.values()]
    .filter((m) => m.uid !== user!.uid && (!q || m.displayName.toLowerCase().includes(q.toLowerCase()) || m.email.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  async function start(uid: string) {
    setBusy(uid);
    setError(null);
    try {
      const id = await ws.openDm(uid);
      onClose();
      nav(`/app/${ws.companyId}/c/${id}`);
    } catch (e) {
      setError(friendlyError(e));
      setBusy(null);
    }
  }

  return (
    <Dialog title="New direct message" description="Only the two of you can read it." onClose={onClose}>
      {error && (
        <div className="alert alert-error" role="alert" style={{ marginBottom: 12 }}>
          {error}
        </div>
      )}
      <input className="input" placeholder="Search by name or email" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" autoFocus />
      <div className="pick-list" style={{ maxHeight: 380 }}>
        {people.map((m) => (
          <button key={m.uid} onClick={() => start(m.uid)} disabled={!!busy}>
            <Avatar id={m.uid} name={m.displayName} online={ws.isOnline(m.uid)} />
            <span style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 500 }}>{m.displayName}</div>
              <div className="hint">
                {ROLE_LABEL[m.role]}
                {m.title ? ` · ${m.title}` : ''}
              </div>
            </span>
            {busy === m.uid && <span className="spinner" />}
          </button>
        ))}
        {!people.length && <p className="hint" style={{ padding: 14 }}>{ws.members.size <= 1 ? 'You are the only one here so far. Invite your team to start chatting.' : 'No one matches.'}</p>}
      </div>
    </Dialog>
  );
}
