import type { ReactNode } from 'react';
import type { Member } from './types';

const URL_RE = /\bhttps?:\/\/[^\s<>()]+[^\s<>().,;:!?'"]/g;
const TOKEN_RE = /(<@[A-Za-z0-9]+>)|(`[^`\n]+`)|(\bhttps?:\/\/[^\s<>()]+[^\s<>().,;:!?'"])/g;
const EMOJI_ONLY = /^(?:\p{Extended_Pictographic}|\p{Emoji_Component}|\u200d|\ufe0f|\s){1,24}$/u;

export function isEmojiOnly(text: string) {
  return text.trim().length > 0 && EMOJI_ONLY.test(text.trim()) && !/^[\d#*\s]+$/.test(text.trim());
}

export function renderText(text: string, members: Map<string, Member>, me: string): ReactNode[] {
  const out: ReactNode[] = [];
  let last = 0;
  let i = 0;
  for (const m of text.matchAll(TOKEN_RE)) {
    const idx = m.index ?? 0;
    if (idx > last) out.push(text.slice(last, idx));
    if (m[1]) {
      const uid = m[1].slice(2, -1);
      const name = members.get(uid)?.displayName ?? 'former member';
      out.push(
        <span key={i++} className={`mention ${uid === me ? 'me' : ''}`}>
          @{name}
        </span>,
      );
    } else if (m[2]) {
      out.push(<code key={i++}>{m[2].slice(1, -1)}</code>);
    } else if (m[3]) {
      out.push(
        <a key={i++} href={m[3]} target="_blank" rel="noopener noreferrer nofollow">
          {m[3]}
        </a>,
      );
    }
    last = idx + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}

/** Plain text for search and notifications. */
export function plainText(text: string, members: Map<string, Member>) {
  return text.replace(/<@([A-Za-z0-9]+)>/g, (_, uid) => '@' + (members.get(uid)?.displayName ?? 'former member'));
}

export function mentionsMe(text: string, me: string) {
  return text.includes(`<@${me}>`);
}

export function hasLink(text: string) {
  return URL_RE.test(text);
}

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
const dayYearFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' });
const fullFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short' });
const dateFmt = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

export const fmtTime = (t: number) => timeFmt.format(t);
export const fmtFull = (t: number) => fullFmt.format(t);
export const fmtDate = (t: number) => dateFmt.format(t);

export function dayKey(t: number) {
  const d = new Date(t);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

export function fmtDay(t: number) {
  const d = new Date(t);
  const today = new Date();
  const yest = new Date();
  yest.setDate(today.getDate() - 1);
  if (dayKey(t) === dayKey(today.getTime())) return 'Today';
  if (dayKey(t) === dayKey(yest.getTime())) return 'Yesterday';
  return d.getFullYear() === today.getFullYear() ? dayFmt.format(d) : dayYearFmt.format(d);
}

export function fmtSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function fmtAgo(t: number | undefined) {
  if (!t) return 'not seen yet';
  const s = (Date.now() - t) / 1000;
  if (s < 300) return 'active now';
  if (s < 3600) return `active ${Math.round(s / 60)} min ago`;
  if (s < 86400) return `active ${Math.round(s / 3600)} h ago`;
  return `last seen ${dateFmt.format(t)}`;
}

export function fileBadge(name: string, mime: string) {
  const ext = name.includes('.') ? name.split('.').pop()!.slice(0, 4).toUpperCase() : '';
  if (ext) return ext;
  if (mime.startsWith('image/')) return 'IMG';
  return 'FILE';
}
