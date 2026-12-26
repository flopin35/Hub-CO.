import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { ROLE_LABEL } from '@shared/roles';
import { db } from '../../lib/firebase';
import { useMessages } from '../../lib/messages';
import { dayKey, fmtDay, plainText } from '../../lib/format';
import { useOnline } from '../../lib/hooks';
import { isPlayBuild } from '../../lib/platform';
import { useSession } from '../../state/session';
import { useCan, useWorkspace } from '../../state/workspace';
import type { DecryptedMessage } from '../../lib/types';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { MessageItem, OutboxItem } from './MessageItem';
import { Composer } from './Composer';
import { ChannelPanel } from './ChannelPanel';
import { InviteDialog } from './InviteDialog';

const GROUP_MS = 5 * 60_000;

export function ChannelView({ panelOpen, setPanelOpen }: { panelOpen: boolean; setPanelOpen: (v: boolean) => void }) {
  const { channelId = '' } = useParams();
  const ws = useWorkspace();
  const can = useCan();
  const { user } = useSession();
  const uid = user!.uid;
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const online = useOnline();
  const ch = ws.channels.find((c) => c.id === channelId);
  const isMember = !!ch?.memberIds.includes(uid);
  const msgs = useMessages(ws.companyId, channelId, uid, ws.keyring, ws.keyVersion, isMember);
  const scroller = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);
  const [showJump, setShowJump] = useState(false);
  const [search, setSearch] = useState<string | null>(null);
  const [editing, setEditing] = useState<DecryptedMessage | null>(null);
  const [typing, setTyping] = useState<string[]>([]);
  const [inviteOpen, setInviteOpen] = useState(params.get('welcome') === '1' && can('members.invite') && ws.members.size <= 1);
  const [waitedLong, setWaitedLong] = useState(false);
  const readAtOpen = useRef<number | null>(null);
  const prevHeight = useRef<number | null>(null);

  // Read marker captured when the channel opens, for the "New" divider.
  useEffect(() => {
    readAtOpen.current = ws.reads.get(channelId) ?? 0;
    atBottom.current = true;
    setSearch(null);
    setEditing(null);
    setWaitedLong(false);
    const t = setTimeout(() => setWaitedLong(true), 8000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [channelId]);

  useEffect(() => {
    if (params.get('welcome')) {
      params.delete('welcome');
      setParams(params, { replace: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Typing indicators.
  useEffect(() => {
    if (!isMember) return;
    return onSnapshot(
      collection(db, 'companies', ws.companyId, 'channels', channelId, 'typing'),
      (snap) => {
        const now = Date.now();
        const list: string[] = [];
        snap.forEach((d) => {
          const at = d.get('at')?.toMillis?.() ?? 0;
          if (d.id !== uid && now - at < 7000) list.push(d.id);
        });
        setTyping(list);
      },
      () => undefined,
    );
  }, [ws.companyId, channelId, uid, isMember]);
  useEffect(() => {
    if (!typing.length) return;
    const t = setTimeout(() => setTyping([]), 7000);
    return () => clearTimeout(t);
  }, [typing]);

  const lastTyping = useRef(0);
  const onTyping = useCallback(() => {
    if (Date.now() - lastTyping.current < 3500) return;
    lastTyping.current = Date.now();
    setDoc(doc(db, 'companies', ws.companyId, 'channels', channelId, 'typing', uid), { at: serverTimestamp() }).catch(() => undefined);
  }, [ws.companyId, channelId, uid]);

  const list = msgs.messages;
  const filtered = useMemo(() => {
    if (!list || !search?.trim()) return list;
    const q = search.trim().toLowerCase();
    return list.filter((m) => m.body && (plainText(m.body.text, ws.members).toLowerCase().includes(q) || m.body.file?.name.toLowerCase().includes(q)));
  }, [list, search, ws.members]);

  // Scrolling: stick to the bottom for new messages, keep position when older ones load.
  const onScroll = useCallback(() => {
    const el = scroller.current;
    if (!el) return;
    const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
    atBottom.current = dist < 80;
    setShowJump(dist > 600);
    if (atBottom.current && document.visibilityState === 'visible' && isMember) ws.markRead(channelId);
    if (el.scrollTop < 200 && msgs.hasMore && prevHeight.current === null && !search) {
      prevHeight.current = el.scrollHeight;
      msgs.loadMore();
    }
  }, [ws, channelId, isMember, msgs, search]);

  useLayoutEffect(() => {
    const el = scroller.current;
    if (!el) return;
    if (prevHeight.current !== null) {
      el.scrollTop += el.scrollHeight - prevHeight.current;
      prevHeight.current = null;
    } else if (atBottom.current) {
      el.scrollTop = el.scrollHeight;
    }
  }, [filtered, msgs.outbox.length, typing.length]);

  // Images load after layout; keep pinned to the bottom while they do.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (atBottom.current) el.scrollTop = el.scrollHeight;
    });
    const inner = el.firstElementChild;
    if (inner) ro.observe(inner);
    return () => ro.disconnect();
  }, [channelId]);

  useEffect(() => {
    if (list && isMember && atBottom.current && document.visibilityState === 'visible') ws.markRead(channelId);
    const onVis = () => document.visibilityState === 'visible' && atBottom.current && isMember && ws.markRead(channelId);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [list, channelId, isMember, ws]);

  const jumpToLatest = () => {
    const el = scroller.current;
    if (!el) return;
    el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
  };

  const send = useCallback(
    async (text: string, files: File[]) => {
      atBottom.current = true;
      if (lastTyping.current) {
        lastTyping.current = 0;
        deleteDoc(doc(db, 'companies', ws.companyId, 'channels', channelId, 'typing', uid)).catch(() => undefined);
      }
      if (!files.length) return msgs.send(text);
      // The text goes with the first file; remaining files follow as their own messages.
      await msgs.send(text, files[0]);
      for (const f of files.slice(1)) await msgs.send('', f);
    },
    [msgs, ws.companyId, channelId, uid],
  );

  if (!ch) {
    return (
      <main className="main" id="main">
        <div className="topbar">
          <Link to={`/app/${ws.companyId}`} className="icon-btn back" aria-label="Back to channels">
            <Icon name="back" />
          </Link>
        </div>
        <div className="empty">
          <div>
            <h2>Channel not found</h2>
            <p>It may have been deleted, or you no longer have access.</p>
            <div className="actions">
              <Link className="btn" to={`/app/${ws.companyId}`}>
                Back to channels
              </Link>
            </div>
          </div>
        </div>
      </main>
    );
  }

  const isDm = ch.kind === 'dm';
  const label = ws.channelLabel(ch);
  const other = isDm ? ws.members.get(ch.memberIds.find((u) => u !== uid) ?? uid) : null;
  const keyReady = !!ws.keyring?.current(channelId);
  const securing = isMember && !keyReady;
  const lastRead = readAtOpen.current ?? 0;
  let shownNew = false;

  return (
    <>
      <main className="main" id="main" aria-label={isDm ? `Conversation with ${label}` : `Channel ${label}`}>
        <header className="topbar">
          <Link to={`/app/${ws.companyId}`} className="icon-btn back" aria-label="Back to channels">
            <Icon name="back" />
          </Link>
          {isDm && other && <Avatar id={other.uid} name={other.displayName} online={ws.isOnline(other.uid)} size={30} />}
          <div className="title">
            <h1>
              {!isDm && <span className="hash">{ch.kind === 'private' ? <Icon name="lock" size={15} /> : '#'}</span>}
              <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>{label}</span>
            </h1>
            {(ch.topic || isDm) && <div className="topic">{isDm && other ? (other.title ? `${other.title} · ${ROLE_LABEL[other.role]}` : ROLE_LABEL[other.role]) : ch.topic}</div>}
          </div>
          <button className="lock-chip" onClick={() => setPanelOpen(true)} title="End-to-end encrypted" aria-label="End-to-end encrypted. Show details">
            <Icon name="lock" />
            <span className="hide-xs">Encrypted</span>
          </button>
          {!isDm && (
            <button className="facepile" onClick={() => setPanelOpen(!panelOpen)} aria-label={`${ch.memberIds.length} members. Show channel details`}>
              <span className="stack">
                {ch.memberIds.slice(0, 3).map((id) => (
                  <Avatar key={id} id={id} name={ws.members.get(id)?.displayName ?? '?'} />
                ))}
              </span>
              {ch.memberIds.length}
            </button>
          )}
          <button className="icon-btn" onClick={() => setSearch(search === null ? '' : null)} aria-label="Search this conversation" aria-pressed={search !== null}>
            <Icon name="search" />
          </button>
          <button className="icon-btn" onClick={() => setPanelOpen(!panelOpen)} aria-label="Details" aria-pressed={panelOpen}>
            <Icon name="info" />
          </button>
        </header>

        {!online && (
          <div className="banner" role="status">
            <Icon name="alert" size={16} />
            <span className="grow">You’re offline. Messages you send will go out when you reconnect.</span>
          </div>
        )}
        {search !== null && (
          <div className="banner info" role="search">
            <Icon name="search" size={16} />
            <input
              className="input"
              style={{ flex: 1, minHeight: 34, padding: '4px 10px' }}
              placeholder={`Search ${isDm ? 'this conversation' : '#' + label}`}
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => e.key === 'Escape' && setSearch(null)}
              autoFocus
              aria-label="Search messages"
            />
            {search && (
              <span className="hint" aria-live="polite">
                {filtered?.length ?? 0} found
              </span>
            )}
            {msgs.hasMore && (
              <button className="btn btn-sm" onClick={msgs.loadMore}>
                Search older
              </button>
            )}
            <button className="btn btn-sm btn-ghost" onClick={() => setSearch(null)}>
              Close
            </button>
          </div>
        )}

        <div className="messages" ref={scroller} onScroll={onScroll} role="log" aria-live="polite" aria-relevant="additions" aria-label="Messages" tabIndex={0}>
          <div>
            {!msgs.hasMore && !search && (
              <div className="msg-intro">
                {isDm && other ? <Avatar id={other.uid} name={other.displayName} size={52} /> : <div className="tile">{ch.kind === 'private' ? <Icon name="lock" size={22} /> : '#'}</div>}
                <h2 style={{ marginTop: isDm ? 14 : 0 }}>{isDm ? label : `Welcome to #${label}`}</h2>
                <p>
                  {isDm
                    ? `This is the start of your private conversation with ${label}.`
                    : ch.id === 'general'
                      ? 'This channel is for the whole company. Everyone except guests joins it automatically.'
                      : ch.topic || `This is the very beginning of #${label}.`}
                </p>
                <div className="e2e">
                  <Icon name="shield" />
                  <span>Messages and files here are end-to-end encrypted. Only {isDm ? 'the two of you' : 'members of this channel'} hold the key. Hub CO cannot read them.</span>
                </div>
                {ch.id === 'general' && can('members.invite') && ws.members.size <= 1 && (
                  <button className="btn btn-primary" style={{ marginTop: 16 }} onClick={() => setInviteOpen(true)}>
                    <Icon name="users" size={16} /> Invite your team
                  </button>
                )}
              </div>
            )}
            {msgs.hasMore && !search && (
              <div style={{ display: 'grid', gap: 10, padding: '16px 24px' }} aria-hidden="true">
                {[0, 1].map((i) => (
                  <div key={i} style={{ display: 'flex', gap: 12 }}>
                    <div className="skeleton" style={{ width: 36, height: 36, borderRadius: 9 }} />
                    <div style={{ flex: 1, display: 'grid', gap: 6 }}>
                      <div className="skeleton" style={{ width: 140, height: 12 }} />
                      <div className="skeleton" style={{ width: '60%', height: 12 }} />
                    </div>
                  </div>
                ))}
              </div>
            )}
            {filtered === null && (
              <div style={{ padding: 24 }} role="status">
                <span className="spinner" /> <span className="sr-only">Loading messages</span>
              </div>
            )}
            {filtered?.map((m, i) => {
              const prev = filtered[i - 1];
              const t = m.createdAt ?? Date.now();
              const newDay = !prev || dayKey(prev.createdAt ?? 0) !== dayKey(t);
              const grouped = !newDay && prev && prev.senderId === m.senderId && t - (prev.createdAt ?? 0) < GROUP_MS && !prev.deleted;
              const showNew = !shownNew && !search && lastRead > 0 && t > lastRead && m.senderId !== uid;
              if (showNew) shownNew = true;
              return (
                <Fragment key={m.id}>
                  {newDay && (
                    <div className="day-divider" role="separator">
                      <span>{fmtDay(t)}</span>
                    </div>
                  )}
                  {showNew && (
                    <div className="new-divider" role="separator" aria-label="New messages">
                      New
                    </div>
                  )}
                  <MessageItem
                    m={m}
                    grouped={!!grouped && !showNew}
                    channelId={channelId}
                    onEdit={() => setEditing(m)}
                    onDelete={() => msgs.remove(m)}
                    onReact={(e) => msgs.react(m, e)}
                    highlight={search ?? undefined}
                    waitingLong={waitedLong}
                  />
                </Fragment>
              );
            })}
            {msgs.outbox.map((o) => (
              <OutboxItem key={o.id} item={o} onRetry={() => msgs.retry(o.id)} onDiscard={() => msgs.discard(o.id)} />
            ))}
            {search && filtered && !filtered.length && (
              <div className="empty" style={{ padding: 40 }}>
                <p>No messages match “{search}”{msgs.hasMore ? ' in the loaded history. Try searching older messages.' : '.'}</p>
              </div>
            )}
          </div>
        </div>

        {showJump && (
          <button className="btn btn-ink btn-sm jump-latest" onClick={jumpToLatest}>
            <Icon name="arrowDown" size={15} /> Jump to latest
          </button>
        )}

        <div className="typing" aria-live="polite">
          {typing.length > 0 && (
            <>
              <span className="dots" aria-hidden="true">
                <i />
                <i />
                <i />
              </span>
              <span>
                {typing
                  .slice(0, 3)
                  .map((id) => ws.members.get(id)?.displayName.split(' ')[0] ?? 'Someone')
                  .join(', ')}{' '}
                {typing.length === 1 ? 'is' : 'are'} typing…
              </span>
            </>
          )}
        </div>

        <div className="composer-wrap">
          {!isMember ? (
            <div className="composer-locked">
              <span>You are viewing #{label}. Join to read and send messages.</span>
              <button className="btn btn-primary btn-sm" onClick={() => ws.joinChannel(channelId)}>
                Join channel
              </button>
            </div>
          ) : !ws.canSend ? (
            <div className="composer-locked">
              <span>Your company’s plan has ended, so this space is read-only.</span>
              {can('billing.manage') && !isPlayBuild() && (
                <button className="btn btn-primary btn-sm" onClick={() => nav(`/app/${ws.companyId}/settings/billing`)}>
                  Renew plan
                </button>
              )}
            </div>
          ) : securing ? (
            <div className="composer-locked" role="status">
              <span style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                <span className="spinner" />
                {waitedLong
                  ? 'Waiting for a teammate’s device to share this channel’s key with you. This happens automatically when one of them is online.'
                  : 'Securing this conversation…'}
              </span>
            </div>
          ) : other && !ws.members.has(other.uid) ? (
            <div className="composer-locked">This person has left the company.</div>
          ) : (
            <Composer
              key={channelId}
              channelId={channelId}
              placeholder={isDm ? `Message ${label}` : `Message #${label}`}
              memberIds={ch.memberIds}
              editing={editing}
              onCancelEdit={() => setEditing(null)}
              onSaveEdit={async (text) => {
                if (editing) await msgs.edit(editing, text);
                setEditing(null);
              }}
              onSend={send}
              onTyping={onTyping}
              onEditLast={() => {
                const mine = [...(list ?? [])].reverse().find((m) => m.senderId === uid && m.body && !m.deleted);
                if (mine) setEditing(mine);
              }}
            />
          )}
        </div>
      </main>
      {panelOpen && <ChannelPanel channel={ch} onClose={() => setPanelOpen(false)} />}
      {inviteOpen && <InviteDialog onClose={() => setInviteOpen(false)} />}
    </>
  );
}
