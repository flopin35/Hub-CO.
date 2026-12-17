import { memo, useEffect, useRef, useState } from 'react';
import { ROLE_LABEL } from '@shared/roles';
import { fetchFile } from '../../lib/messages';
import { fileBadge, fmtFull, fmtSize, fmtTime, isEmojiOnly, plainText, renderText } from '../../lib/format';
import { isTouch } from '../../lib/hooks';
import { useSession } from '../../state/session';
import { useWorkspace } from '../../state/workspace';
import type { DecryptedMessage, FileRef, MessageBody } from '../../lib/types';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { Sheet } from '../Menu';
import { ConfirmDialog } from '../Dialog';
import { useToast } from '../Toast';

export const QUICK = ['👍', '✅', '😂', '🙏', '👀', '🎉'];
export const EMOJI = ['👍', '👎', '✅', '❌', '😂', '😊', '😍', '🙏', '👀', '🎉', '🔥', '💯', '🤔', '😮', '😢', '👏', '💪', '🚀', '⚠️', '❤️', '🙌', '👌', '📌', '⏰'];

function EmojiPicker({ onPick, onClose, anchor }: { onPick: (e: string) => void; onClose: () => void; anchor: DOMRect }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.querySelector('button')?.focus();
    const down = (e: MouseEvent) => !ref.current?.contains(e.target as Node) && onClose();
    const key = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    setTimeout(() => document.addEventListener('mousedown', down), 0);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('mousedown', down);
      document.removeEventListener('keydown', key);
    };
  }, [onClose]);
  const width = 8 * 38 + 12;
  const left = Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8));
  const top = anchor.top > 220 ? anchor.top - 130 : anchor.bottom + 6;
  return (
    <div ref={ref} className="emoji-pop" style={{ position: 'fixed', left, top }} role="dialog" aria-label="Pick a reaction">
      {EMOJI.map((e) => (
        <button key={e} onClick={() => (onPick(e), onClose())} aria-label={`React with ${e}`}>
          {e}
        </button>
      ))}
    </div>
  );
}

export function Attachment({ file }: { file: FileRef }) {
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const isImage = file.mime.startsWith('image/') && file.mime !== 'image/svg+xml' && file.size < 12 * 1024 * 1024;
  const box = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!isImage) return;
    let made: string | null = null;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          io.disconnect();
          fetchFile(file)
            .then((b) => setUrl((made = URL.createObjectURL(b))))
            .catch(() => setErr(true));
        }
      },
      { rootMargin: '400px' },
    );
    if (box.current) io.observe(box.current);
    return () => {
      io.disconnect();
      if (made) URL.revokeObjectURL(made);
    };
  }, [file, isImage]);

  async function download() {
    setBusy(true);
    try {
      const blob = await fetchFile(file);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = file.name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 4000);
    } catch {
      setErr(true);
    } finally {
      setBusy(false);
    }
  }

  if (isImage) {
    const ratio = file.width && file.height ? file.width / file.height : 4 / 3;
    const w = Math.min(420, file.width ?? 420);
    return (
      <>
        <button ref={box} className="image-att" style={{ width: w, aspectRatio: String(ratio) }} onClick={() => url && setOpen(true)} aria-label={`Open image ${file.name}`}>
          {url ? (
            <img src={url} alt={file.name} width={file.width} height={file.height} />
          ) : (
            <span className="ph" style={{ height: '100%' }}>
              {err ? 'Could not load image' : <span className="spinner" />}
            </span>
          )}
        </button>
        {open && url && (
          <div className="lightbox" role="dialog" aria-modal="true" aria-label={file.name} onClick={() => setOpen(false)} onKeyDown={(e) => e.key === 'Escape' && setOpen(false)}>
            <div className="bar" onClick={(e) => e.stopPropagation()}>
              <span>{file.name}</span>
              <span style={{ display: 'flex' }}>
                <button className="icon-btn" onClick={download} aria-label="Download">
                  <Icon name="download" />
                </button>
                <button className="icon-btn" onClick={() => setOpen(false)} aria-label="Close" autoFocus>
                  <Icon name="close" />
                </button>
              </span>
            </div>
            <img src={url} alt={file.name} onClick={(e) => e.stopPropagation()} />
          </div>
        )}
      </>
    );
  }
  return (
    <button className="attachment" onClick={download} disabled={busy} aria-label={`Download ${file.name}, ${fmtSize(file.size)}`}>
      <span className="ficon">{busy ? <span className="spinner" /> : fileBadge(file.name, file.mime)}</span>
      <span style={{ minWidth: 0 }}>
        <div className="fname">{file.name}</div>
        <div className="fsize">{err ? 'Download failed, tap to retry' : `${fmtSize(file.size)} · encrypted`}</div>
      </span>
      <Icon name="download" size={18} />
    </button>
  );
}

function Body({ body, me }: { body: MessageBody; me: string }) {
  const { members } = useWorkspace();
  return (
    <>
      {body.text && <div className={`msg-body ${isEmojiOnly(body.text) && !body.file ? 'emoji-only' : ''}`}>{renderText(body.text, members, me)}</div>}
      {body.file && <Attachment file={body.file} />}
    </>
  );
}

export const MessageItem = memo(function MessageItem({
  m,
  grouped,
  onEdit,
  onDelete,
  onReact,
  highlight,
  waitingLong,
}: {
  m: DecryptedMessage;
  grouped: boolean;
  channelId: string;
  onEdit: () => void;
  onDelete: () => void;
  onReact: (emoji: string) => void;
  highlight?: string;
  waitingLong: boolean;
}) {
  const ws = useWorkspace();
  const { user } = useSession();
  const toast = useToast();
  const uid = user!.uid;
  const sender = ws.members.get(m.senderId);
  const name = sender?.displayName ?? 'Former member';
  const mine = m.senderId === uid;
  const [picker, setPicker] = useState<DOMRect | null>(null);
  const [sheet, setSheet] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const press = useRef<ReturnType<typeof setTimeout> | null>(null);
  const canModerate = ws.role === 'owner' || ws.role === 'admin';
  const t = m.createdAt ?? Date.now();

  const actions = !m.deleted && m.body;
  const copy = async () => {
    if (!m.body) return;
    await navigator.clipboard.writeText(plainText(m.body.text, ws.members)).catch(() => undefined);
    toast('Copied');
  };

  const touchStart = () => {
    if (!isTouch() || !actions) return;
    press.current = setTimeout(() => {
      navigator.vibrate?.(10);
      setSheet(true);
    }, 420);
  };
  const touchEnd = () => press.current && clearTimeout(press.current);

  const reactions = Object.entries(m.reactions ?? {}).filter(([, users]) => users?.length);

  return (
    <div
      className={`msg ${grouped ? '' : 'first'} ${m.pending ? 'pending' : ''} ${picker ? 'menu-open' : ''}`}
      onTouchStart={touchStart}
      onTouchEnd={touchEnd}
      onTouchMove={touchEnd}
      onContextMenu={(e) => {
        if (isTouch() && actions) {
          e.preventDefault();
          setSheet(true);
        }
      }}
      data-highlight={highlight ? 'true' : undefined}
    >
      {grouped ? (
        <span className="gutter" aria-hidden="true">
          {fmtTime(t)}
        </span>
      ) : (
        <Avatar id={m.senderId} name={name} />
      )}
      <div style={{ minWidth: 0 }}>
        {!grouped && (
          <div className="msg-head">
            <span className="who">{name}</span>
            {sender && sender.role !== 'member' && <span className="role-tag">{ROLE_LABEL[sender.role]}</span>}
            <time className="when" dateTime={new Date(t).toISOString()} title={fmtFull(t)}>
              {fmtTime(t)}
            </time>
          </div>
        )}
        {m.deleted ? (
          <div className="msg-deleted">This message was deleted.</div>
        ) : m.body ? (
          <>
            <Body body={m.body} me={uid} />
            {m.editedAt && <span className="msg-meta">(edited)</span>}
            {m.pending && <span className="msg-meta">Sending…</span>}
          </>
        ) : (
          <div className="msg-locked" title="This device does not have the key for this message yet">
            <Icon name="lock" />
            {waitingLong ? 'Encrypted message. Waiting for the key from a teammate.' : 'Decrypting…'}
          </div>
        )}
        {reactions.length > 0 && (
          <div className="reactions">
            {reactions.map(([emoji, users]) => {
              const minePick = users.includes(uid);
              const names = users.map((u) => (u === uid ? 'You' : (ws.members.get(u)?.displayName ?? 'Someone'))).join(', ');
              return (
                <button key={emoji} className={`reaction ${minePick ? 'mine' : ''}`} onClick={() => onReact(emoji)} aria-pressed={minePick} title={names} aria-label={`${emoji} ${users.length}, ${names}`}>
                  <span>{emoji}</span>
                  <span>{users.length}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>

      {actions && (
        <div className="msg-actions" role="toolbar" aria-label="Message actions">
          {QUICK.slice(0, 3).map((e) => (
            <button key={e} onClick={() => onReact(e)} aria-label={`React with ${e}`} title={`React ${e}`}>
              {e}
            </button>
          ))}
          <button onClick={(e) => setPicker((e.currentTarget as HTMLElement).getBoundingClientRect())} aria-label="More reactions" title="More reactions">
            <Icon name="smile" />
          </button>
          <button onClick={copy} aria-label="Copy text" title="Copy text">
            <Icon name="copy" />
          </button>
          {mine && (
            <button onClick={onEdit} aria-label="Edit message" title="Edit">
              <Icon name="edit" />
            </button>
          )}
          {(mine || canModerate) && (
            <button onClick={() => setConfirmDelete(true)} aria-label="Delete message" title="Delete">
              <Icon name="trash" />
            </button>
          )}
        </div>
      )}
      {picker && <EmojiPicker anchor={picker} onPick={onReact} onClose={() => setPicker(null)} />}
      {sheet && (
        <Sheet onClose={() => setSheet(false)} label="Message actions">
          <div className="quick">
            {QUICK.map((e) => (
              <button key={e} onClick={() => (onReact(e), setSheet(false))} aria-label={`React with ${e}`}>
                {e}
              </button>
            ))}
          </div>
          <button className="item" onClick={() => (copy(), setSheet(false))}>
            <Icon name="copy" /> Copy text
          </button>
          {mine && (
            <button className="item" onClick={() => (onEdit(), setSheet(false))}>
              <Icon name="edit" /> Edit message
            </button>
          )}
          {(mine || canModerate) && (
            <button className="item danger" onClick={() => (setSheet(false), setConfirmDelete(true))}>
              <Icon name="trash" /> Delete message
            </button>
          )}
        </Sheet>
      )}
      {confirmDelete && (
        <ConfirmDialog
          title="Delete this message?"
          body={<p>It will be removed for everyone in this conversation. This cannot be undone.</p>}
          confirmLabel="Delete"
          danger
          onConfirm={() => {
            onDelete();
            setConfirmDelete(false);
          }}
          onClose={() => setConfirmDelete(false)}
        />
      )}
    </div>
  );
});

export function OutboxItem({
  item,
  onRetry,
  onDiscard,
}: {
  item: { id: string; body: MessageBody; status: 'sending' | 'failed'; progress?: number; error?: string; file?: File };
  onRetry: () => void;
  onDiscard: () => void;
}) {
  const ws = useWorkspace();
  const { user } = useSession();
  const me = ws.members.get(user!.uid)!;
  return (
    <div className={`msg first ${item.status === 'failed' ? 'failed' : 'pending'}`}>
      <Avatar id={me.uid} name={me.displayName} />
      <div style={{ minWidth: 0 }}>
        <div className="msg-head">
          <span className="who">{me.displayName}</span>
          <span className="when">{item.status === 'failed' ? 'Not sent' : item.file ? `Encrypting and uploading ${Math.round((item.progress ?? 0) * 100)}%` : 'Sending…'}</span>
        </div>
        {item.body.text && <div className="msg-body">{item.body.text}</div>}
        {item.file && (
          <div className="attachment" style={{ cursor: 'default' }}>
            <span className="ficon">{fileBadge(item.file.name, item.file.type)}</span>
            <span style={{ minWidth: 0, flex: 1 }}>
              <div className="fname">{item.file.name}</div>
              <div className="meter" style={{ marginTop: 6, width: 180 }}>
                <span style={{ width: `${Math.round((item.progress ?? 0) * 100)}%`, background: 'var(--green)' }} />
              </div>
            </span>
          </div>
        )}
        {item.status === 'failed' && (
          <div className="msg-failed-row" role="alert">
            <Icon name="alert" size={14} />
            <span>{item.error || 'Could not send.'}</span>
            <button onClick={onRetry}>Retry</button>
            <button onClick={onDiscard}>Discard</button>
          </div>
        )}
      </div>
    </div>
  );
}
