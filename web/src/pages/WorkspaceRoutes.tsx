import { useEffect, useMemo, useState } from 'react';
import { Navigate, Route, Routes, useLocation, useNavigate, useParams } from 'react-router-dom';
import { WorkspaceProvider, useWorkspace } from '../state/workspace';
import { Boot } from '../components/Boot';
import { Sidebar } from '../components/workspace/Sidebar';
import { ChannelView } from '../components/workspace/ChannelView';
import { Settings } from '../components/workspace/Settings';
import { useMediaQuery } from '../lib/hooks';
import { LAST_COMPANY } from './AppHome';
import { useSession } from '../state/session';
import { usePush } from '../lib/push';

const lastChannelKey = (cid: string) => `hubco-last-channel-${cid}`;

export default function WorkspaceRoutes() {
  const { companyId = '' } = useParams();
  return (
    <WorkspaceProvider companyId={companyId} key={companyId}>
      <Shell />
    </WorkspaceProvider>
  );
}

function Shell() {
  const ws = useWorkspace();
  const { profile } = useSession();
  const loc = useLocation();
  const nav = useNavigate();
  const [panelOpen, setPanelOpen] = useState(false);
  const inSub = /\/(c|settings)\//.test(loc.pathname + '/');
  usePush(ws.companyId);

  useEffect(() => {
    try {
      localStorage.setItem(LAST_COMPANY, ws.companyId);
    } catch {
      /* ignore */
    }
  }, [ws.companyId]);

  // Remember the last open channel.
  useEffect(() => {
    const m = loc.pathname.match(/\/c\/([^/]+)/);
    if (m) {
      try {
        localStorage.setItem(lastChannelKey(ws.companyId), m[1]);
      } catch {
        /* ignore */
      }
    }
  }, [loc.pathname, ws.companyId]);

  // Unread total in the tab title and the installed app badge.
  const unread = useMemo(
    () =>
      ws.channels.filter((c) => c.memberIds.includes(ws.me?.uid ?? '') && c.lastMessageAt && c.lastMessageAt > (ws.reads.get(c.id) ?? 0) + 1000).length,
    [ws.channels, ws.reads, ws.me],
  );
  useEffect(() => {
    const name = ws.company?.name ?? 'Hub CO';
    document.title = unread ? `(${unread}) ${name} · Hub CO` : `${name} · Hub CO`;
    const nav = navigator as Navigator & { setAppBadge?: (n: number) => Promise<void>; clearAppBadge?: () => Promise<void> };
    if (unread) nav.setAppBadge?.(unread).catch(() => undefined);
    else nav.clearAppBadge?.().catch(() => undefined);
  }, [unread, ws.company?.name]);

  // Removed from the company while signed in, or the company was deleted.
  useEffect(() => {
    if (ws.missing && profile) {
      const t = setTimeout(() => nav('/app', { replace: true }), 50);
      return () => clearTimeout(t);
    }
  }, [ws.missing, profile, nav]);

  if (ws.missing) return <Boot />;
  if (!ws.ready) return <Boot label="Opening your workspace" />;

  return (
    <div className={`shell ${inSub ? 'show-main' : ''} ${panelOpen ? 'with-panel' : ''}`}>
      <Sidebar />
      <Routes>
        <Route index element={<WorkspaceIndex />} />
        <Route path="c/:channelId" element={<ChannelView panelOpen={panelOpen} setPanelOpen={setPanelOpen} />} />
        <Route path="settings/*" element={<Settings />} />
        <Route path="*" element={<Navigate to="." replace />} />
      </Routes>
    </div>
  );
}

function WorkspaceIndex() {
  const ws = useWorkspace();
  const desktop = useMediaQuery('(min-width: 901px)');
  if (!desktop) return <main className="main" id="main" />;
  let last: string | null = null;
  try {
    last = localStorage.getItem(lastChannelKey(ws.companyId));
  } catch {
    /* ignore */
  }
  const mine = ws.channels.filter((c) => c.memberIds.includes(ws.me!.uid) && !c.archived);
  const target = mine.find((c) => c.id === last) ?? mine.find((c) => c.id === 'general') ?? mine[0];
  if (target) return <Navigate to={`c/${target.id}${location.search}`} replace />;
  return (
    <main className="main" id="main">
      <div className="empty">
        <div>
          <h2>No channels yet</h2>
          <p>You have not been added to any channels. Ask a teammate to add you, or start a direct message from the sidebar.</p>
        </div>
      </div>
    </main>
  );
}
