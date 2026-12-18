import { collection, limit, onSnapshot, orderBy, query } from 'firebase/firestore';
import { useEffect, useState } from 'react';
import { ROLE_LABEL, type Role } from '@shared/roles';
import { formatMoney, planById } from '@shared/billing';
import { db } from '../../lib/firebase';
import { useWorkspace } from '../../state/workspace';

interface Entry {
  id: string;
  at: number;
  action: string;
  actor: string | null;
  actorName: string;
  [k: string]: unknown;
}

const PAGE = 100;

function role(r: unknown) {
  return ROLE_LABEL[r as Role] ?? String(r ?? '');
}

/** One sentence per entry, in plain words. */
function describe(e: Entry): string {
  const who = e.actorName || 'Someone';
  const target = (e.targetName as string) || 'a former member';
  switch (e.action) {
    case 'company.created':
      return `${who} created the company`;
    case 'company.renamed':
      return `${who} renamed the company from “${e.from}” to “${e.to}”`;
    case 'invite.created':
      return `${who} created an invite for a ${role(e.role).toLowerCase()}${e.email ? ` (${e.email})` : ''}`;
    case 'invite.revoked':
      return `${who} cancelled an invite${e.email ? ` for ${e.email}` : ''}`;
    case 'member.joined':
      return `${who} joined as ${role(e.role).toLowerCase()}`;
    case 'member.left':
      return `${who} left the company`;
    case 'member.removed':
      return `${who} removed ${target}`;
    case 'role.changed':
      return `${who} changed ${target} from ${role(e.from).toLowerCase()} to ${role(e.to).toLowerCase()}`;
    case 'owner.transferred':
      return `${who} handed ownership to ${target}`;
    case 'channel.deleted':
      return `${who} deleted #${e.name}`;
    case 'billing.renewOff':
      return `${who} turned off auto-renew`;
    case 'payment.received':
      return `Payment received for the ${planById(String(e.planId))?.name ?? ''} plan: ${formatMoney(Number(e.amount), String(e.currency))}`;
    case 'payment.failed':
      return 'A renewal payment failed';
    default:
      return `${who}: ${e.action}`;
  }
}

function when(t: number) {
  if (!t) return 'just now';
  return new Date(t).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function AuditLog() {
  const ws = useWorkspace();
  const [count, setCount] = useState(PAGE);
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [error, setError] = useState(false);

  useEffect(
    () =>
      onSnapshot(
        query(collection(db, 'companies', ws.companyId, 'audit'), orderBy('at', 'desc'), limit(count)),
        (snap) => {
          setError(false);
          setEntries(snap.docs.map((d) => ({ ...d.data(), id: d.id, at: d.get('at')?.toMillis?.() ?? 0 }) as Entry));
        },
        () => setError(true),
      ),
    [ws.companyId, count],
  );

  return (
    <section className="set-section">
      <div>
        <h2>Security log</h2>
        <p className="desc">Who joined, left, changed roles or handled billing. Only admins and the owner can see this. Messages are never logged.</p>
      </div>
      <div>
      {error ? (
        <div className="alert alert-error" role="alert">
          The log could not be loaded. Check your connection and try again.
        </div>
      ) : entries === null ? (
        <p className="hint" aria-busy="true">
          Loading…
        </p>
      ) : entries.length === 0 ? (
        <p className="hint">Nothing recorded yet. Changes to members, roles and billing will appear here.</p>
      ) : (
        <>
          <ol className="audit-list">
            {entries.map((e) => (
              <li key={e.id}>
                <span className="what">{describe(e)}</span>
                <time className="hint" dateTime={e.at ? new Date(e.at).toISOString() : undefined}>
                  {when(e.at)}
                </time>
              </li>
            ))}
          </ol>
          {entries.length >= count && (
            <button className="btn btn-sm" style={{ marginTop: 12 }} onClick={() => setCount((c) => c + PAGE)}>
              Show older entries
            </button>
          )}
        </>
      )}
      </div>
    </section>
  );
}
