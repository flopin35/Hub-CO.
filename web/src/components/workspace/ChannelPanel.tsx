import { doc, updateDoc } from 'firebase/firestore';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { ROLE_LABEL } from '@shared/roles';
import { api } from '../../lib/api';
import { db } from '../../lib/firebase';
import { friendlyError } from '../../lib/errors';
import { fmtAgo } from '../../lib/format';
import { useSession } from '../../state/session';
import { useCan, useWorkspace } from '../../state/workspace';
import type { Channel } from '../../lib/types';
import { Avatar } from '../Avatar';
import { ConfirmDialog, Dialog } from '../Dialog';
import { Field } from '../Field';
import { Icon } from '../Icon';
import { useToast } from '../Toast';

export function Fingerprint({ value }: { value: string }) {
  const groups = value.split(' ');
  return (
    <div className="fingerprint" aria-label={`Safety number ${value}`}>
      {groups.map((g, i) => (
        <span key={i}>{g}</span>
      ))}
    </div>
  );
}

export function ChannelPanel({ channel: ch, onClose }: { channel: Channel; onClose: () => void }) {
  const ws = useWorkspace();
  const can = useCan();
  const { user, identity } = useSession();
  const toast = useToast();
  const nav = useNavigate();
  const uid = user!.uid;
  const isDm = ch.kind === 'dm';
  const manage = ch.createdBy === uid || can('channels.manageAny');
  const [editOpen, setEditOpen] = useState(false);
  const [addOpen, setAddOpen] = useState(false);
  const [confirm, setConfirm] = useState<null | 'leave' | 'delete' | { remove: string }>(null);
  const [busy, setBusy] = useState(false);
  const other = isDm ? ws.members.get(ch.memberIds.find((u) => u !== uid) ?? '') : null;
  const members = ch.memberIds.map((id) => ws.members.get(id)).filter(Boolean) as NonNullable<ReturnType<typeof ws.members.get>>[];
  members.sort((a, b) => (a.uid === uid ? -1 : b.uid === uid ? 1 : a.displayName.localeCompare(b.displayName)));

  async function run(fn: () => Promise<unknown>, done?: string) {
    setBusy(true);
    try {
      await fn();
      if (done) toast(done);
      setConfirm(null);
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
    } finally {
      setBusy(false);
    }
  }

  return (
    <aside className="panel" aria-label="Conversation details">
      <div className="panel-head">
        <h2>{isDm ? 'Conversation details' : `#${ch.name}`}</h2>
        <button className="icon-btn" onClick={onClose} aria-label="Close details">
          <Icon name="close" />
        </button>
      </div>
      <div className="panel-body">
        {isDm && other && (
          <div className="panel-section" style={{ display: 'grid', gap: 10, justifyItems: 'start' }}>
            <Avatar id={other.uid} name={other.displayName} size={64} online={ws.isOnline(other.uid)} />
            <div>
              <div style={{ fontWeight: 600, fontSize: 18 }}>{other.displayName}</div>
              <div className="hint">
                {other.title ? `${other.title} · ` : ''}
                {ROLE_LABEL[other.role]} · {fmtAgo(other.lastActive)}
              </div>
              {other.email && <div className="hint">{other.email}</div>}
            </div>
          </div>
        )}

        {!isDm && (
          <div className="panel-section">
            <h3>About</h3>
            <div style={{ display: 'grid', gap: 6 }}>
              <div>{ch.topic || <span className="hint">No topic set.</span>}</div>
              <div className="hint">
                {ch.kind === 'private' ? 'Private channel, only members can see it.' : 'Open channel, anyone except guests can join.'}
              </div>
              {manage && (
                <button className="btn btn-sm" style={{ justifySelf: 'start', marginTop: 6 }} onClick={() => setEditOpen(true)}>
                  <Icon name="edit" size={15} /> Edit name and topic
                </button>
              )}
            </div>
          </div>
        )}

        {ch.memberIds.includes(uid) && (
          <div className="panel-section">
            <h3>Notifications</h3>
            <label className="switch-row">
              <span>
                <span style={{ display: 'block' }}>Mute this conversation</span>
                <span className="hint">No phone or desktop alerts. New messages still show in the sidebar.</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={ws.muted.has(ch.id)}
                onChange={() => run(() => ws.toggleMute(ch.id), ws.muted.has(ch.id) ? 'Notifications on' : 'Muted')}
                disabled={busy}
              />
            </label>
          </div>
        )}

        {!isDm && (
          <div className="panel-section">
            <h3>
              {members.length} {members.length === 1 ? 'member' : 'members'}
            </h3>
            <div>
              {members.map((m) => (
                <div className="person-row" key={m.uid}>
                  <Avatar id={m.uid} name={m.displayName} online={ws.isOnline(m.uid)} />
                  <div className="info">
                    <div className="n">
                      {m.displayName}
                      {m.uid === uid ? ' (you)' : ''}
                    </div>
                    <div className="s">
                      {ROLE_LABEL[m.role]}
                      {m.title ? ` · ${m.title}` : ''}
                    </div>
                  </div>
                  {m.uid !== uid && (
                    <button
                      className="icon-btn"
                      aria-label={`Message ${m.displayName}`}
                      title="Message"
                      onClick={async () => nav(`/app/${ws.companyId}/c/${await ws.openDm(m.uid)}`)}
                    >
                      <Icon name="message" />
                    </button>
                  )}
                  {manage && m.uid !== uid && ch.id !== 'general' && (
                    <button className="icon-btn" aria-label={`Remove ${m.displayName} from channel`} title="Remove from channel" onClick={() => setConfirm({ remove: m.uid })}>
                      <Icon name="close" />
                    </button>
                  )}
                </div>
              ))}
            </div>
            {ch.memberIds.includes(uid) && ch.id !== 'general' && (
              <button className="btn btn-sm" style={{ marginTop: 10 }} onClick={() => setAddOpen(true)}>
                <Icon name="plus" size={15} /> Add people
              </button>
            )}
          </div>
        )}

        <div className="panel-section">
          <h3>Encryption</h3>
          <div style={{ display: 'grid', gap: 10, fontSize: 14 }}>
            <div className="alert alert-ok" style={{ fontSize: 13.5 }}>
              <Icon name="shield" size={18} />
              <span>
                End-to-end encrypted with AES-256. Keys are created on members’ devices and never reach Hub CO’s servers in readable form.
                {ch.keyVersion > 1 && ` The key has been rotated ${ch.keyVersion - 1} ${ch.keyVersion === 2 ? 'time' : 'times'} after membership changes.`}
              </span>
            </div>
            {isDm && other ? (
              <>
                {other.keyInvalid && (
                  <div className="alert alert-error" role="alert" style={{ fontSize: 13.5 }}>
                    {other.displayName.split(' ')[0]}’s encryption key failed a security check, so this device will not share any new keys with it. Check with them in person or on a call before
                    you send anything sensitive.
                  </div>
                )}
                <div className="hint">
                  To confirm no one is in the middle, compare this safety number with {other.displayName.split(' ')[0]}, in person or on a call. It should match on both of your
                  screens.
                </div>
                <Fingerprint value={combinedNumber(identity!.fingerprint, other.publicKeyFp, uid, other.uid)} />
              </>
            ) : (
              <>
                <div className="hint">Your device’s safety number. Teammates can compare it with what they see on your profile.</div>
                <Fingerprint value={identity!.fingerprint} />
              </>
            )}
          </div>
        </div>

        {!isDm && ch.memberIds.includes(uid) && ch.id !== 'general' && (
          <div className="panel-section" style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
            <button className="btn btn-sm" onClick={() => setConfirm('leave')}>
              <Icon name="door" size={15} /> Leave channel
            </button>
            {manage && (
              <button className="btn btn-sm btn-danger" onClick={() => setConfirm('delete')}>
                <Icon name="trash" size={15} /> Delete channel
              </button>
            )}
          </div>
        )}
      </div>

      {editOpen && <EditChannelDialog channel={ch} onClose={() => setEditOpen(false)} />}
      {addOpen && <AddPeopleDialog channel={ch} onClose={() => setAddOpen(false)} />}
      {confirm === 'leave' && (
        <ConfirmDialog
          title={`Leave #${ch.name}?`}
          body={<p>{ch.kind === 'private' ? 'You will need to be added again to rejoin.' : 'You can rejoin any time from Browse channels.'}</p>}
          confirmLabel="Leave"
          busy={busy}
          onConfirm={() =>
            run(async () => {
              await ws.leaveChannel(ch.id);
              nav(`/app/${ws.companyId}`);
            }, `You left #${ch.name}`)
          }
          onClose={() => setConfirm(null)}
        />
      )}
      {confirm === 'delete' && (
        <ConfirmDialog
          title={`Delete #${ch.name}?`}
          body={<p>All messages and files in this channel will be permanently deleted for everyone. This cannot be undone.</p>}
          confirmLabel="Delete channel"
          danger
          busy={busy}
          onConfirm={() =>
            run(async () => {
              await api.deleteChannel({ companyId: ws.companyId, channelId: ch.id });
              nav(`/app/${ws.companyId}`);
            }, 'Channel deleted')
          }
          onClose={() => setConfirm(null)}
        />
      )}
      {confirm && typeof confirm === 'object' && (
        <ConfirmDialog
          title={`Remove ${ws.members.get(confirm.remove)?.displayName} from #${ch.name}?`}
          body={<p>{ch.kind === 'private' ? 'They will lose access, and the channel key is rotated so they cannot read anything sent afterwards.' : 'They can rejoin later from Browse channels.'}</p>}
          confirmLabel="Remove"
          danger
          busy={busy}
          onConfirm={() => run(() => api.removeFromChannel({ companyId: ws.companyId, channelId: ch.id, uid: confirm.remove }), 'Removed from channel')}
          onClose={() => setConfirm(null)}
        />
      )}
    </aside>
  );
}

/** Same number on both sides of a DM: digits from both keys, ordered by user id. */
function combinedNumber(mine: string, theirs: string, me: string, them: string) {
  const [a, b] = me < them ? [mine, theirs] : [theirs, mine];
  const ga = a.split(' ');
  const gb = b.split(' ');
  return [...ga.slice(0, 6), ...gb.slice(0, 6)].join(' ');
}

function EditChannelDialog({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  const ws = useWorkspace();
  const toast = useToast();
  const [name, setName] = useState(channel.name);
  const [topic, setTopic] = useState(channel.topic ?? '');
  const [busy, setBusy] = useState(false);
  const clean = name
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  const taken = ws.channels.some((c) => c.id !== channel.id && c.kind !== 'dm' && c.name === clean);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!clean || taken) return;
    setBusy(true);
    try {
      await updateDoc(doc(db, 'companies', ws.companyId, 'channels', channel.id), { name: channel.id === 'general' ? channel.name : clean, topic: topic.trim() });
      toast('Channel updated');
      onClose();
    } catch (err) {
      toast(friendlyError(err), { kind: 'error' });
      setBusy(false);
    }
  }

  return (
    <Dialog
      title="Edit channel"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" type="submit" form="edit-ch" disabled={busy || !clean || taken}>
            {busy && <span className="spinner" />}
            Save
          </button>
        </>
      }
    >
      <form id="edit-ch" onSubmit={save}>
        <Field label="Name" error={taken ? 'A channel with that name already exists.' : null} hint={channel.id === 'general' ? 'The general channel cannot be renamed.' : undefined}>
          {(p) => <input {...p} className="input" value={name} onChange={(e) => setName(e.target.value)} disabled={channel.id === 'general'} maxLength={60} />}
        </Field>
        <Field label="Topic">
          {(p) => <textarea {...p} className="textarea" value={topic} onChange={(e) => setTopic(e.target.value)} maxLength={250} />}
        </Field>
      </form>
    </Dialog>
  );
}

function AddPeopleDialog({ channel, onClose }: { channel: Channel; onClose: () => void }) {
  const ws = useWorkspace();
  const toast = useToast();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const people = [...ws.members.values()]
    .filter((m) => !channel.memberIds.includes(m.uid) && !(channel.kind === 'public' && m.role === 'guest') && (!q || m.displayName.toLowerCase().includes(q.toLowerCase())))
    .sort((a, b) => a.displayName.localeCompare(b.displayName));

  async function add() {
    setBusy(true);
    try {
      await ws.addToChannel(channel.id, [...picked]);
      toast(`Added ${picked.size} ${picked.size === 1 ? 'person' : 'people'}`);
      onClose();
    } catch (e) {
      toast(friendlyError(e), { kind: 'error' });
      setBusy(false);
    }
  }

  return (
    <Dialog
      title={`Add people to #${channel.name}`}
      description="They will be able to read the channel’s history."
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={add} disabled={busy || !picked.size}>
            {busy && <span className="spinner" />}
            Add {picked.size || ''}
          </button>
        </>
      }
    >
      <input className="input" placeholder="Search people" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search people" autoFocus />
      <div className="pick-list">
        {people.map((m) => (
          <label key={m.uid}>
            <input
              type="checkbox"
              checked={picked.has(m.uid)}
              onChange={(e) => {
                const n = new Set(picked);
                if (e.target.checked) n.add(m.uid);
                else n.delete(m.uid);
                setPicked(n);
              }}
            />
            <Avatar id={m.uid} name={m.displayName} />
            <span style={{ flex: 1 }}>{m.displayName}</span>
            <span className="hint">{ROLE_LABEL[m.role]}</span>
          </label>
        ))}
        {!people.length && <p className="hint" style={{ padding: 12 }}>Everyone is already here.</p>}
      </div>
    </Dialog>
  );
}
