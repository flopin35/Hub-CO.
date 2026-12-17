import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from 'react';
import { MAX_FILE } from '../../lib/messages';
import { fmtSize } from '../../lib/format';
import { isTouch } from '../../lib/hooks';
import { useSession } from '../../state/session';
import { useWorkspace } from '../../state/workspace';
import type { DecryptedMessage } from '../../lib/types';
import { Avatar } from '../Avatar';
import { Icon } from '../Icon';
import { useToast } from '../Toast';

const draftKey = (cid: string, ch: string) => `hubco-draft-${cid}-${ch}`;

export function Composer({
  channelId,
  placeholder,
  memberIds,
  editing,
  onCancelEdit,
  onSaveEdit,
  onSend,
  onTyping,
  onEditLast,
}: {
  channelId: string;
  placeholder: string;
  memberIds: string[];
  editing: DecryptedMessage | null;
  onCancelEdit: () => void;
  onSaveEdit: (text: string) => Promise<void>;
  onSend: (text: string, files: File[]) => Promise<void>;
  onTyping: () => void;
  onEditLast: () => void;
}) {
  const ws = useWorkspace();
  const { user } = useSession();
  const toast = useToast();
  const ta = useRef<HTMLTextAreaElement>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(() => sessionStorage.getItem(draftKey(ws.companyId, channelId)) ?? '');
  const [files, setFiles] = useState<File[]>([]);
  const [dragging, setDragging] = useState(false);
  const [mention, setMention] = useState<{ q: string; start: number; index: number } | null>(null);
  const mentionMap = useRef(new Map<string, string>()); // "@Display Name" -> uid

  // Autosize.
  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = '0px';
    el.style.height = Math.min(el.scrollHeight, window.innerHeight * 0.4) + 'px';
  }, [text]);

  // Save drafts per channel.
  useEffect(() => {
    if (editing) return;
    const t = setTimeout(() => {
      if (text) sessionStorage.setItem(draftKey(ws.companyId, channelId), text);
      else sessionStorage.removeItem(draftKey(ws.companyId, channelId));
    }, 300);
    return () => clearTimeout(t);
  }, [text, ws.companyId, channelId, editing]);

  // Enter edit mode.
  const draftBeforeEdit = useRef('');
  useEffect(() => {
    if (!editing?.body) return;
    draftBeforeEdit.current = text;
    const display = editing.body.text.replace(/<@([A-Za-z0-9]+)>/g, (_, uid) => {
      const n = '@' + (ws.members.get(uid)?.displayName ?? 'former member');
      mentionMap.current.set(n, uid);
      return n;
    });
    setText(display);
    requestAnimationFrame(() => {
      ta.current?.focus();
      ta.current?.setSelectionRange(display.length, display.length);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  useEffect(() => {
    if (!isTouch()) ta.current?.focus();
  }, [channelId]);

  const candidates = useMemo(() => {
    if (!mention) return [];
    const q = mention.q.toLowerCase();
    return memberIds
      .map((id) => ws.members.get(id))
      .filter((m): m is NonNullable<typeof m> => !!m && m.uid !== user!.uid && m.displayName.toLowerCase().includes(q))
      .slice(0, 6);
  }, [mention, memberIds, ws.members, user]);

  function updateMention(value: string, caret: number) {
    const before = value.slice(0, caret);
    const m = before.match(/(^|\s)@([\p{L}\p{N}._-]{0,30})$/u);
    if (m) setMention({ q: m[2], start: caret - m[2].length - 1, index: 0 });
    else setMention(null);
  }

  function pickMention(uid: string) {
    const member = ws.members.get(uid);
    if (!member || !mention || !ta.current) return;
    const token = '@' + member.displayName;
    mentionMap.current.set(token, uid);
    const caret = ta.current.selectionStart;
    const next = text.slice(0, mention.start) + token + ' ' + text.slice(caret);
    setText(next);
    setMention(null);
    const pos = mention.start + token.length + 1;
    requestAnimationFrame(() => {
      ta.current?.focus();
      ta.current?.setSelectionRange(pos, pos);
    });
  }

  function encodeMentions(value: string) {
    let out = value;
    // Longest names first so "Ama Mensah" wins over "Ama".
    for (const [token, uid] of [...mentionMap.current].sort((a, b) => b[0].length - a[0].length)) {
      out = out.split(token).join(`<@${uid}>`);
    }
    return out;
  }

  function addFiles(list: FileList | File[]) {
    const ok: File[] = [];
    for (const f of Array.from(list)) {
      if (f.size > MAX_FILE) toast(`${f.name} is ${fmtSize(f.size)}. Files can be up to 25 MB.`, { kind: 'error' });
      else ok.push(f);
    }
    setFiles((cur) => [...cur, ...ok].slice(0, 10));
  }

  async function submit() {
    const value = text.trim();
    if (editing) {
      if (!value) return;
      await onSaveEdit(encodeMentions(value));
      setText(draftBeforeEdit.current);
      return;
    }
    if (!value && !files.length) return;
    const encoded = encodeMentions(value);
    const toSend = files;
    setText('');
    setFiles([]);
    setMention(null);
    sessionStorage.removeItem(draftKey(ws.companyId, channelId));
    mentionMap.current.clear();
    await onSend(encoded, toSend);
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (mention && candidates.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const d = e.key === 'ArrowDown' ? 1 : -1;
        setMention({ ...mention, index: (mention.index + d + candidates.length) % candidates.length });
        return;
      }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        pickMention(candidates[mention.index].uid);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        setMention(null);
        return;
      }
    }
    if (e.key === 'Escape' && editing) {
      e.preventDefault();
      setText(draftBeforeEdit.current);
      onCancelEdit();
      return;
    }
    if (e.key === 'ArrowUp' && !text && !editing && !files.length) {
      e.preventDefault();
      onEditLast();
      return;
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !isTouch()) {
      e.preventDefault();
      void submit();
    }
  }

  function onPaste(e: ClipboardEvent) {
    const pasted = [...e.clipboardData.files];
    if (pasted.length) {
      e.preventDefault();
      addFiles(pasted);
    }
  }

  function onDrop(e: DragEvent) {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) addFiles(e.dataTransfer.files);
  }

  const canSend = !!text.trim() || (!!files.length && !editing);

  return (
    <div style={{ position: 'relative' }}>
      {mention && candidates.length > 0 && (
        <div className="mention-pop" role="listbox" aria-label="Mention someone">
          {candidates.map((m, i) => (
            <button key={m.uid} role="option" aria-selected={i === mention.index} onMouseDown={(e) => (e.preventDefault(), pickMention(m.uid))}>
              <Avatar id={m.uid} name={m.displayName} online={ws.isOnline(m.uid)} />
              <span>{m.displayName}</span>
            </button>
          ))}
        </div>
      )}
      <div
        className={`composer ${dragging ? 'dragging' : ''}`}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
      >
        {editing && (
          <div className="edit-banner">
            <span>Editing message</span>
            <button
              type="button"
              onClick={() => {
                setText(draftBeforeEdit.current);
                onCancelEdit();
              }}
            >
              Cancel (Esc)
            </button>
          </div>
        )}
        {files.length > 0 && (
          <div className="pending-files">
            {files.map((f, i) => (
              <div className="pending-file" key={i}>
                <Icon name="file" size={16} />
                <span>{f.name}</span>
                <span className="hint">{fmtSize(f.size)}</span>
                <button className="icon-btn" onClick={() => setFiles(files.filter((_, j) => j !== i))} aria-label={`Remove ${f.name}`}>
                  <Icon name="close" />
                </button>
              </div>
            ))}
          </div>
        )}
        <label className="sr-only" htmlFor={`composer-${channelId}`}>
          {placeholder}
        </label>
        <textarea
          id={`composer-${channelId}`}
          ref={ta}
          rows={1}
          value={text}
          placeholder={dragging ? 'Drop files to attach' : placeholder}
          onChange={(e) => {
            setText(e.target.value);
            updateMention(e.target.value, e.target.selectionStart);
            if (e.target.value) onTyping();
          }}
          onKeyDown={onKeyDown}
          onPaste={onPaste}
          onBlur={() => setTimeout(() => setMention(null), 150)}
          enterKeyHint={isTouch() ? 'enter' : 'send'}
          autoComplete="off"
          spellCheck
          maxLength={8000}
          aria-autocomplete="list"
        />
        <div className="composer-bar">
          <input ref={fileInput} type="file" multiple hidden onChange={(e) => (e.target.files && addFiles(e.target.files), (e.target.value = ''))} />
          {!editing && (
            <button type="button" className="icon-btn" onClick={() => fileInput.current?.click()} aria-label="Attach files" title="Attach files (encrypted)">
              <Icon name="paperclip" />
            </button>
          )}
          <button
            type="button"
            className="icon-btn"
            aria-label="Mention someone"
            title="Mention someone"
            onClick={() => {
              const el = ta.current!;
              const pos = el.selectionStart;
              const pre = text.slice(0, pos);
              const insert = (pre && !/\s$/.test(pre) ? ' ' : '') + '@';
              const next = pre + insert + text.slice(pos);
              setText(next);
              requestAnimationFrame(() => {
                el.focus();
                el.setSelectionRange(pos + insert.length, pos + insert.length);
                updateMention(next, pos + insert.length);
              });
            }}
          >
            <span style={{ fontWeight: 600, fontSize: 17 }}>@</span>
          </button>
          <span className="grow" />
          <span className="hint">
            <span className="kbd">Enter</span> to send · <span className="kbd">Shift</span>+<span className="kbd">Enter</span> new line
          </span>
          <button type="button" className="send-btn" onClick={() => void submit()} disabled={!canSend} aria-label={editing ? 'Save edit' : 'Send message'}>
            <Icon name={editing ? 'check' : 'send'} />
          </button>
        </div>
      </div>
    </div>
  );
}
