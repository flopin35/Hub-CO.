import { doc, getDoc } from 'firebase/firestore';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import { ROLE_LABEL } from '@shared/roles';
import { TRIAL_DAYS, hasAccess } from '@shared/billing';
import { db } from '../../lib/firebase';
import { isPlayBuild } from '../../lib/platform';
import { getTheme, setTheme, type Theme } from '../../lib/theme';
import { useSession } from '../../state/session';
import { useCan, useWorkspace } from '../../state/workspace';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { Menu } from '../Menu';
import { useInstall } from '../../lib/install';
import { NewChannelDialog, BrowseChannelsDialog, NewDmDialog } from './ChannelDialogs';
import { InviteDialog } from './InviteDialog';
import type { Channel } from '../../lib/types';

export function Sidebar() {
  const ws = useWorkspace();
  const can = useCan();
  const { profile, signOut, user } = useSession();
  const nav = useNavigate();
  const loc = useLocation();
  const [filter, setFilter] = useState('');
  const [menu, setMenu] = useState<null | { kind: 'company' | 'me' | 'add'; x: number; y: number }>(null);
  const [dialog, setDialog] = useState<null | 'channel' | 'browse' | 'dm' | 'invite'>(null);
  const [companies, setCompanies] = useState<{ id: string; name: string }[]>([]);
  const searchRef = useRef<HTMLInputElement>(null);
  const app = useInstall();
  const uid = user!.uid;

  useEffect(() => {
    const ids = profile?.companyIds ?? [];
    Promise.all(ids.map((id) => getDoc(doc(db, 'companies', id)).then((s) => ({ id, name: (s.get('name') as string) ?? 'Company' })).catch(() => null))).then((r) =>
      setCompanies(r.filter(Boolean) as { id: string; name: string }[]),
    );
  }, [profile?.companyIds]);

  // Ctrl/Cmd+K jumps to the search box.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const f = filter.trim().toLowerCase();
  const mine = ws.channels.filter((c) => c.memberIds.includes(uid) && !c.archived);
  const rooms = mine
    .filter((c) => c.kind !== 'dm')
    .filter((c) => !f || c.name.toLowerCase().includes(f))
    .sort((a, b) => (a.id === 'general' ? -1 : b.id === 'general' ? 1 : a.name.localeCompare(b.name)));
  const dms = mine
    .filter((c) => c.kind === 'dm')
    .filter((c) => !f || ws.channelLabel(c).toLowerCase().includes(f))
    .sort((a, b) => (b.lastMessageAt ?? 0) - (a.lastMessageAt ?? 0));
  const people = useMemo(
    () =>
      f
        ? [...ws.members.values()].filter((m) => m.uid !== uid && m.displayName.toLowerCase().includes(f) && !dms.some((d) => d.memberIds.includes(m.uid)))
        : [],
    [f, ws.members, uid, dms],
  );
  const publicToJoin = f && ws.role !== 'guest' ? ws.channels.filter((c) => c.kind === 'public' && !c.memberIds.includes(uid) && c.name.toLowerCase().includes(f)) : [];

  const unread = (c: Channel) => !loc.pathname.endsWith(`/c/${c.id}`) && !!c.lastMessageAt && c.lastMessageAt > (ws.reads.get(c.id) ?? 0) + 1000;
  const plan = ws.company!.plan;
  const daysLeft = Math.max(0, Math.ceil((plan.trialEndsAt - Date.now()) / 86400000));
  const active = hasAccess(plan);

  function open(e: React.MouseEvent, kind: 'company' | 'me' | 'add') {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    setMenu({ kind, x: r.left, y: kind === 'me' ? r.top - 8 : r.bottom + 6 });
  }

  async function startDm(other: string) {
    setFilter('');
    const id = await ws.openDm(other);
    nav(`/app/${ws.companyId}/c/${id}`);
  }

  async function join(id: string) {
    setFilter('');
    await ws.joinChannel(id);
    nav(`/app/${ws.companyId}/c/${id}`);
  }

  const me = ws.me!;
  const theme = getTheme();

  return (
    <nav className="sidebar" aria-label="Workspace">
      <div className="side-head">
        <button className="company-switch" onClick={(e) => open(e, 'company')} aria-haspopup="menu" aria-expanded={menu?.kind === 'company'}>
          <span className="company-tile" aria-hidden="true">
            {ws.company!.name.slice(0, 1).toUpperCase()}
          </span>
          <span style={{ minWidth: 0 }}>
            <div className="name">{ws.company!.name}</div>
            <div className="sub">{ws.members.size} {ws.members.size === 1 ? 'member' : 'members'}</div>
          </span>
          <Icon name="down" size={16} />
        </button>
        {can('members.invite') && (
          <button className="icon-btn" onClick={() => setDialog('invite')} aria-label="Invite people" title="Invite people">
            <Icon name="users" />
          </button>
        )}
      </div>

      <label className="side-search">
        <Icon name="search" />
        <span className="sr-only">Find channels and people</span>
        <input
          ref={searchRef}
          type="search"
          placeholder="Jump to…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => e.key === 'Escape' && setFilter('')}
        />
        <span className="kbd" aria-hidden="true" style={{ background: 'transparent', borderColor: '#34403a', color: 'var(--side-muted)' }}>
          {navigator.platform.includes('Mac') ? '⌘K' : 'Ctrl K'}
        </span>
      </label>

      {plan.status === 'trialing' && active && (
        <div className="plan-strip">
          <span>
            Free trial · <strong>{daysLeft} {daysLeft === 1 ? 'day' : 'days'} left</strong>
          </span>
          <div className="bar" aria-hidden="true">
            <span style={{ width: `${Math.min(100, ((TRIAL_DAYS - daysLeft) / TRIAL_DAYS) * 100)}%` }} />
          </div>
          {can('billing.manage') && !isPlayBuild() && <Link to={`/app/${ws.companyId}/settings/billing`}>Choose a plan</Link>}
        </div>
      )}
      {!active && (
        <div className="plan-strip warn" role="status">
          <span>
            <strong>{!plan.planId ? 'Free trial over.' : plan.status === 'trialing' || plan.status === 'expired' ? 'Your plan has ended.' : 'Payment needed.'}</strong> Messages are read-only.
          </span>
          {can('billing.manage') && !isPlayBuild() ? <Link to={`/app/${ws.companyId}/settings/billing`}>{plan.planId ? 'Renew now' : 'Choose a plan'}</Link> : <span>Ask the company owner to renew.</span>}
        </div>
      )}

      <div className="side-scroll">
        <div className="side-section">
          <div className="side-section-head">
            <span id="channels-h">Channels</span>
            {ws.role !== 'guest' && (
              <button className="icon-btn" onClick={(e) => open(e, 'add')} aria-label="Add a channel" title="Add a channel">
                <Icon name="plus" />
              </button>
            )}
          </div>
          <ul role="list" aria-labelledby="channels-h" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {rooms.map((c) => (
              <li key={c.id}>
                <NavLink to={`/app/${ws.companyId}/c/${c.id}`} className={({ isActive }) => `side-item ${isActive ? 'active' : ''} ${unread(c) ? 'unread' : ''} ${ws.muted.has(c.id) ? 'muted' : ''}`}>
                  <span className="hash" aria-hidden="true">
                    {c.kind === 'private' ? <Icon name="lock" /> : '#'}
                  </span>
                  <span className="label-text">{c.name}</span>
                  {ws.muted.has(c.id) && <span className="sr-only">, muted</span>}
                  {unread(c) && !ws.muted.has(c.id) && <span className="dot" aria-label="unread" />}
                </NavLink>
              </li>
            ))}
            {publicToJoin.map((c) => (
              <li key={c.id}>
                <button className="side-item" style={{ width: '100%', border: 0, background: 'none', cursor: 'pointer' }} onClick={() => join(c.id)}>
                  <span className="hash">#</span>
                  <span className="label-text" style={{ textAlign: 'left' }}>
                    {c.name}
                  </span>
                  <span style={{ fontSize: 12 }}>Join</span>
                </button>
              </li>
            ))}
            {!rooms.length && !publicToJoin.length && (
              <li className="side-item" style={{ fontSize: 13.5 }}>
                {f ? 'No matching channels' : 'No channels yet'}
              </li>
            )}
          </ul>
        </div>

        <div className="side-section">
          <div className="side-section-head">
            <span id="dms-h">Direct messages</span>
            <button className="icon-btn" onClick={() => setDialog('dm')} aria-label="New direct message" title="New direct message">
              <Icon name="plus" />
            </button>
          </div>
          <ul role="list" aria-labelledby="dms-h" style={{ listStyle: 'none', margin: 0, padding: 0 }}>
            {dms.map((c) => {
              const other = c.memberIds.find((u) => u !== uid) ?? uid;
              return (
                <li key={c.id}>
                  <NavLink to={`/app/${ws.companyId}/c/${c.id}`} className={({ isActive }) => `side-item ${isActive ? 'active' : ''} ${unread(c) ? 'unread' : ''} ${ws.muted.has(c.id) ? 'muted' : ''}`}>
                    <Avatar id={other} name={ws.channelLabel(c)} online={ws.isOnline(other)} />
                    <span className="label-text">{ws.channelLabel(c)}</span>
                    {ws.muted.has(c.id) && <span className="sr-only">, muted</span>}
                  {unread(c) && !ws.muted.has(c.id) && <span className="dot" aria-label="unread" />}
                  </NavLink>
                </li>
              );
            })}
            {people.map((m) => (
              <li key={m.uid}>
                <button className="side-item" style={{ width: '100%', border: 0, background: 'none', cursor: 'pointer' }} onClick={() => startDm(m.uid)}>
                  <Avatar id={m.uid} name={m.displayName} online={ws.isOnline(m.uid)} />
                  <span className="label-text" style={{ textAlign: 'left' }}>
                    {m.displayName}
                  </span>
                  <span style={{ fontSize: 12 }}>Message</span>
                </button>
              </li>
            ))}
            {!dms.length && !people.length && (
              <li>
                <button className="side-item" style={{ width: '100%', border: 0, background: 'none', cursor: 'pointer', fontSize: 14 }} onClick={() => setDialog('dm')}>
                  <span className="hash">
                    <Icon name="plus" />
                  </span>
                  <span className="label-text" style={{ textAlign: 'left' }}>
                    {f ? 'No one matches' : 'Message a teammate'}
                  </span>
                </button>
              </li>
            )}
          </ul>
        </div>
      </div>

      <div className="side-foot">
        <button className="me-btn" onClick={(e) => open(e, 'me')} aria-haspopup="menu" aria-expanded={menu?.kind === 'me'}>
          <Avatar id={me.uid} name={me.displayName} online />
          <span className="who">
            <div>{me.displayName}</div>
            <div className="r">{ROLE_LABEL[me.role]}</div>
          </span>
        </button>
        <NavLink to={`/app/${ws.companyId}/settings`} className="icon-btn" aria-label="Settings" title="Settings">
          <Icon name="settings" />
        </NavLink>
      </div>

      {menu?.kind === 'company' && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} label="Companies">
          <div className="head">Your companies</div>
          {companies.map((c) => (
            <button key={c.id} role="menuitem" onClick={() => nav(`/app/${c.id}`)}>
              <span className="company-tile" style={{ width: 24, height: 24, fontSize: 12, borderRadius: 6, background: 'var(--paper-2)' }}>
                {c.name.slice(0, 1).toUpperCase()}
              </span>
              <span style={{ flex: 1 }}>{c.name}</span>
              {c.id === ws.companyId && <Icon name="check" />}
            </button>
          ))}
          <div className="sep" />
          <button role="menuitem" onClick={() => nav('/app/new')}>
            <Icon name="plus" /> Create another company
          </button>
          {can('company.edit') && (
            <button role="menuitem" onClick={() => nav(`/app/${ws.companyId}/settings/company`)}>
              <Icon name="building" /> Company settings
            </button>
          )}
        </Menu>
      )}
      {menu?.kind === 'add' && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} label="Add a channel">
          {(can('channels.createPublic') || can('channels.createPrivate')) && (
            <button role="menuitem" onClick={() => setDialog('channel')}>
              <Icon name="plus" /> Create a channel
            </button>
          )}
          <button role="menuitem" onClick={() => setDialog('browse')}>
            <Icon name="search" /> Browse channels
          </button>
        </Menu>
      )}
      {menu?.kind === 'me' && (
        <Menu x={menu.x} y={menu.y} onClose={() => setMenu(null)} label="Account">
          <div className="head">{user?.email}</div>
          <button role="menuitem" onClick={() => nav(`/app/${ws.companyId}/settings/profile`)}>
            <Icon name="edit" /> Profile
          </button>
          <button role="menuitem" onClick={() => nav(`/app/${ws.companyId}/settings/security`)}>
            <Icon name="shield" /> Security and encryption
          </button>
          <div className="sep" />
          {(['system', 'light', 'dark'] as Theme[]).map((t) => (
            <button role="menuitemradio" aria-checked={theme === t} key={t} onClick={() => setTheme(t)}>
              <Icon name={t === 'dark' ? 'moon' : t === 'light' ? 'sun' : 'globe'} />
              <span style={{ flex: 1 }}>{t === 'system' ? 'Match device theme' : t === 'light' ? 'Light theme' : 'Dark theme'}</span>
              {theme === t && <Icon name="check" />}
            </button>
          ))}
          <button role="menuitem" onClick={() => ws.markAllRead()}>
            <Icon name="check" /> Mark everything as read
          </button>
          <div className="sep" />
          {!app.installed && (
            <button role="menuitem" onClick={() => (app.canPrompt ? app.install() : nav('/download'))}>
              <Icon name="download" /> Install the app
            </button>
          )}
          <button role="menuitem" onClick={() => signOut()}>
            <Icon name="logout" /> Sign out
          </button>
        </Menu>
      )}

      {dialog === 'channel' && <NewChannelDialog onClose={() => setDialog(null)} />}
      {dialog === 'browse' && <BrowseChannelsDialog onClose={() => setDialog(null)} />}
      {dialog === 'dm' && <NewDmDialog onClose={() => setDialog(null)} />}
      {dialog === 'invite' && <InviteDialog onClose={() => setDialog(null)} />}
    </nav>
  );
}
