import { useState, type FormEvent } from 'react';
import { ROLE_HELP, ROLE_LABEL, assignableRoles, type Role } from '@shared/roles';
import { api } from '../../lib/api';
import { friendlyError } from '../../lib/errors';
import { useWorkspace } from '../../state/workspace';
import { Dialog } from '../Dialog';
import { Field } from '../Field';
import { Icon } from '../Icon';
import { useToast } from '../Toast';

export function InviteDialog({ onClose }: { onClose: () => void }) {
  const ws = useWorkspace();
  const toast = useToast();
  const roles = assignableRoles(ws.role!);
  const [role, setRole] = useState<Role>(roles.includes('member') ? 'member' : roles[0]);
  const [email, setEmail] = useState('');
  const [link, setLink] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const emailOk = !email.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());

  async function create(e: FormEvent) {
    e.preventDefault();
    if (!emailOk) return;
    setBusy(true);
    setError(null);
    try {
      const { code } = await api.createInvite({ companyId: ws.companyId, role, email: email.trim() || undefined });
      setLink(`${location.origin}/invite/${code}`);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function copy() {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      toast('Invite link copied');
    } catch {
      toast('Select the link and copy it manually', { kind: 'error' });
    }
  }

  async function share() {
    if (!link) return;
    try {
      await navigator.share({ title: `Join ${ws.company?.name} on Hub CO`, text: `You're invited to ${ws.company?.name} on Hub CO, our private team chat.`, url: link });
    } catch {
      /* cancelled */
    }
  }

  return (
    <Dialog
      title={`Invite people to ${ws.company?.name}`}
      description="Send the link privately. It works for 7 days."
      onClose={onClose}
      footer={
        link ? (
          <>
            <button className="btn" onClick={() => setLink(null)}>
              Create another
            </button>
            <button className="btn btn-primary" onClick={onClose}>
              Done
            </button>
          </>
        ) : (
          <>
            <button className="btn" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" form="invite-form" className="btn btn-primary" disabled={busy || !emailOk}>
              {busy && <span className="spinner" />}
              Create invite link
            </button>
          </>
        )
      }
    >
      {link ? (
        <div style={{ display: 'grid', gap: 14 }}>
          <div className="alert alert-ok">
            <Icon name="check" size={18} />
            <span>
              Invite ready for a new <strong>{ROLE_LABEL[role]}</strong>
              {email ? ` (${email.trim()})` : ''}. {email ? 'Only that email address can use it.' : 'Up to 50 people can use this link.'}
            </span>
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="input" readOnly value={link} onFocus={(e) => e.target.select()} aria-label="Invite link" style={{ fontFamily: 'var(--mono)', fontSize: 13 }} />
            <button className="btn" onClick={copy}>
              <Icon name="copy" size={16} /> Copy
            </button>
          </div>
          {'share' in navigator && (
            <button className="btn btn-block" onClick={share}>
              <Icon name="send" size={16} /> Share via…
            </button>
          )}
          <p className="hint">Treat this link like a key: anyone who has it can join while it is valid. You can cancel it any time under Settings, then Members.</p>
        </div>
      ) : (
        <form id="invite-form" onSubmit={create} noValidate>
          {error && (
            <div className="alert alert-error" role="alert" style={{ marginBottom: 14 }}>
              {error}
            </div>
          )}
          <fieldset style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="label" style={{ marginBottom: 8 }}>
              Role
            </legend>
            <div className="seg" style={{ gridAutoFlow: 'row' }}>
              {roles.map((r) => (
                <label key={r}>
                  <input type="radio" name="role" checked={role === r} onChange={() => setRole(r)} />
                  <span>
                    <div className="t">{ROLE_LABEL[r]}</div>
                    <div className="d">{ROLE_HELP[r]}</div>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
          <div style={{ marginTop: 16 }}>
            <Field label="Lock to one email (optional)" hint="Leave empty for a link several people can use." error={!emailOk ? 'Enter a valid email address.' : null}>
              {(p) => <input {...p} className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="name@company.com" />}
            </Field>
          </div>
        </form>
      )}
    </Dialog>
  );
}
