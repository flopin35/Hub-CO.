import {
  collection,
  doc,
  limit,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  writeBatch,
  deleteField,
  FieldPath,
} from 'firebase/firestore';
import { getBytes, ref as sref, uploadBytesResumable } from 'firebase/storage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { db, storage } from './firebase';
import { decryptFile, encryptFile, open, seal } from './crypto';
import type { KeyRing } from './keyring';
import { sendCounter } from './sendLimit';
import { api } from './api';
import { friendlyError } from './errors';
import type { DecryptedMessage, FileRef, MessageBody, MessageDoc } from './types';

export const PAGE = 60;
const MAX_RETRIES = 6;

const EMOJI_KEY = /[^\w-]/; // uids are [A-Za-z0-9_-]; emoji keys are not

/** The emoji this person reacted with, reading both the current and the old layout. */
export function myReactions(r: Record<string, string[]> | undefined, uid: string): string[] {
  const own = r?.[uid];
  return Array.isArray(own) ? own : [];
}

/** Groups reactions by emoji: [{ emoji, uids }], in first-seen order. */
export function groupReactions(r: Record<string, string[]> | undefined): { emoji: string; uids: string[] }[] {
  const out = new Map<string, string[]>();
  for (const [k, list] of Object.entries(r ?? {})) {
    if (!Array.isArray(list)) continue;
    if (EMOJI_KEY.test(k)) {
      // Old layout: reactions[emoji] = [uid, ...]
      const cur = out.get(k) ?? [];
      for (const u of list) if (!cur.includes(u)) cur.push(u);
      out.set(k, cur);
    } else {
      for (const e of list) {
        const cur = out.get(e) ?? [];
        if (!cur.includes(k)) cur.push(k);
        out.set(e, cur);
      }
    }
  }
  return [...out].map(([emoji, uids]) => ({ emoji, uids }));
}
export const MAX_FILE = 25 * 1024 * 1024;

export function messageAad(cid: string, chId: string, mid: string, sender: string) {
  return `${cid}/${chId}/${mid}/${sender}`;
}

interface Outgoing {
  id: string;
  body: MessageBody;
  createdAt: number;
  status: 'sending' | 'failed';
  progress?: number;
  error?: string;
  file?: File;
}

/** Live, decrypted message list for one channel, plus an outbox for sends. */
export function useMessages(cid: string, chId: string, uid: string, keyring: KeyRing | null, keyTick: number, isMember: boolean) {
  const [count, setCount] = useState(PAGE);
  const [raw, setRaw] = useState<MessageDoc[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [decrypted, setDecrypted] = useState<Map<string, MessageBody | null>>(new Map());
  const [outbox, setOutbox] = useState<Outgoing[]>([]);
  const cache = useRef(new Map<string, MessageBody | null>());
  const [attempt, setAttempt] = useState(0);

  // Load the send counter early so the first message goes out without a wait.
  useEffect(() => void sendCounter(cid, uid), [cid, uid]);

  useEffect(() => {
    setRaw(null);
    setCount(PAGE);
    setOutbox([]);
    cache.current = new Map();
    setDecrypted(new Map());
  }, [cid, chId]);

  useEffect(() => setAttempt(0), [cid, chId, isMember]);

  useEffect(() => {
    // Only members may read messages. Start listening once this person has joined.
    if (!isMember) {
      setRaw([]);
      setHasMore(false);
      return;
    }
    let retry: ReturnType<typeof setTimeout> | undefined;
    const q = query(collection(db, 'companies', cid, 'channels', chId, 'messages'), orderBy('createdAt', 'desc'), limit(count));
    const unsub = onSnapshot(
      q,
      { includeMetadataChanges: true },
      (snap) => {
        const list: MessageDoc[] = [];
        snap.forEach((d) => {
          const x = d.data({ serverTimestamps: 'estimate' });
          list.push({
            id: d.id,
            senderId: x.senderId,
            keyVersion: x.keyVersion,
            iv: x.iv,
            ct: x.ct,
            createdAt: x.createdAt?.toMillis?.() ?? Date.now(),
            editedAt: x.editedAt?.toMillis?.(),
            deleted: !!x.deleted,
            reactions: x.reactions,
            pending: d.metadata.hasPendingWrites,
          });
        });
        list.reverse();
        setRaw(list);
        setHasMore(snap.size >= count);
      },
      () => {
        // Right after joining, the server may not know about it yet. A listener that
        // was refused never recovers by itself, so open a new one.
        if (attempt < MAX_RETRIES) retry = setTimeout(() => setAttempt((n) => n + 1), 400 * 2 ** attempt);
        else setRaw([]);
      },
    );
    return () => {
      clearTimeout(retry);
      unsub();
    };
  }, [cid, chId, count, isMember, attempt]);

  // Decrypt whatever is new or edited.
  useEffect(() => {
    if (!raw || !keyring) return;
    let stop = false;
    (async () => {
      let changed = false;
      for (const m of raw) {
        if (m.deleted) continue;
        const tag = `${m.id}:${m.ct.length}:${m.ct.slice(-12)}`;
        if (cache.current.has(tag) && cache.current.get(tag) !== null) continue;
        const key = keyring.get(chId, m.keyVersion);
        if (!key) {
          if (!cache.current.has(tag)) {
            cache.current.set(tag, null);
            changed = true;
          }
          continue;
        }
        try {
          const body = await open<MessageBody>(key, m, messageAad(cid, chId, m.id, m.senderId));
          cache.current.set(tag, body);
        } catch {
          cache.current.set(tag, null);
        }
        changed = true;
      }
      if (changed && !stop) setDecrypted(new Map(cache.current));
    })();
    return () => {
      stop = true;
    };
  }, [raw, keyring, keyTick, cid, chId]);

  const messages: DecryptedMessage[] | null = raw
    ? raw.map((m) => ({ ...m, body: m.deleted ? null : (decrypted.get(`${m.id}:${m.ct.length}:${m.ct.slice(-12)}`) ?? null) }))
    : null;

  const write = useCallback(
    async (id: string, body: MessageBody) => {
      const cur = keyring?.current(chId);
      if (!cur) throw new Error('This channel key has not reached your device yet.');
      const sealed = await seal(cur.key, body, messageAad(cid, chId, id, uid));
      const chRef = doc(db, 'companies', cid, 'channels', chId);
      // Seed the decrypt cache so our own message shows instantly, even offline.
      cache.current.set(`${id}:${sealed.ct.length}:${sealed.ct.slice(-12)}`, body);
      setDecrypted(new Map(cache.current));
      await sendCounter(cid, uid).commit(
        (batch) => {
          batch.set(doc(chRef, 'messages', id), { senderId: uid, keyVersion: cur.version, ...sealed, createdAt: serverTimestamp() });
          batch.update(chRef, { lastMessageAt: serverTimestamp() });
        },
        () => writeBatch(db),
      );
    },
    [cid, chId, uid, keyring],
  );

  const send = useCallback(
    async (text: string, file?: File) => {
      const id = doc(collection(db, 'companies', cid, 'channels', chId, 'messages')).id;
      const item: Outgoing = { id, body: { text }, createdAt: Date.now(), status: 'sending', file };
      if (file) {
        setOutbox((o) => [...o, { ...item, progress: 0 }]);
        try {
          const ref = await uploadEncrypted(cid, chId, id, file, (p) => setOutbox((o) => o.map((x) => (x.id === id ? { ...x, progress: p } : x))));
          item.body = { text, file: ref };
        } catch (e) {
          setOutbox((o) => o.map((x) => (x.id === id ? { ...x, status: 'failed', error: (e as Error).message } : x)));
          return;
        }
        setOutbox((o) => o.filter((x) => x.id !== id));
      }
      try {
        await write(id, item.body);
      } catch (e) {
        setOutbox((o) => [...o.filter((x) => x.id !== id), { ...item, status: 'failed', error: (e as Error).message }]);
      }
    },
    [cid, chId, write],
  );

  const retry = useCallback(
    (id: string) => {
      const item = outbox.find((o) => o.id === id);
      if (!item) return;
      setOutbox((o) => o.filter((x) => x.id !== id));
      if (item.file && !item.body.file) void send(item.body.text, item.file);
      else void write(item.id, item.body).catch((e) => setOutbox((o) => [...o, { ...item, status: 'failed', error: (e as Error).message }]));
    },
    [outbox, send, write],
  );

  const discard = useCallback((id: string) => setOutbox((o) => o.filter((x) => x.id !== id)), []);

  const edit = useCallback(
    async (m: DecryptedMessage, text: string) => {
      const cur = keyring?.current(chId);
      if (!cur || !m.body) return;
      const body: MessageBody = { ...m.body, text };
      const sealed = await seal(cur.key, body, messageAad(cid, chId, m.id, uid));
      cache.current.set(`${m.id}:${sealed.ct.length}:${sealed.ct.slice(-12)}`, body);
      setDecrypted(new Map(cache.current));
      await updateDoc(doc(db, 'companies', cid, 'channels', chId, 'messages', m.id), { ...sealed, keyVersion: cur.version, editedAt: serverTimestamp() });
    },
    [cid, chId, uid, keyring],
  );

  const remove = useCallback(
    async (m: DecryptedMessage) => {
      await updateDoc(doc(db, 'companies', cid, 'channels', chId, 'messages', m.id), {
        deleted: true,
        iv: '',
        ct: '',
        editedAt: serverTimestamp(),
        reactions: deleteField(),
      });
    },
    [cid, chId],
  );

  const react = useCallback(
    async (m: DecryptedMessage, emoji: string) => {
      // Reactions are stored per person: reactions[uid] = [emoji, ...].
      const mineNow = myReactions(m.reactions, uid);
      const next = mineNow.includes(emoji) ? mineNow.filter((e) => e !== emoji) : [...mineNow, emoji].slice(-8);
      await updateDoc(
        doc(db, 'companies', cid, 'channels', chId, 'messages', m.id),
        new FieldPath('reactions', uid),
        next.length ? next : deleteField(),
      );
    },
    [cid, chId, uid],
  );

  return {
    messages,
    outbox,
    hasMore,
    loadMore: () => setCount((c) => c + PAGE),
    send,
    retry,
    discard,
    edit,
    remove,
    react,
  };
}

async function imageSize(file: File): Promise<{ width: number; height: number } | null> {
  if (!file.type.startsWith('image/') || file.type === 'image/svg+xml') return null;
  try {
    const bmp = await createImageBitmap(file);
    const out = { width: bmp.width, height: bmp.height };
    bmp.close();
    return out;
  } catch {
    return null;
  }
}

async function uploadEncrypted(cid: string, chId: string, mid: string, file: File, onProgress: (p: number) => void): Promise<FileRef> {
  if (file.size > MAX_FILE) throw new Error('Files can be up to 25 MB.');
  const [{ blob, secret }, dims] = await Promise.all([file.arrayBuffer().then(encryptFile), imageSize(file)]);
  const path = `companies/${cid}/channels/${chId}/${mid}`;
  await api.reserveUpload({ companyId: cid, channelId: chId, fileId: mid, size: blob.size }).catch((e) => {
    throw new Error(friendlyError(e));
  });
  await new Promise<void>((resolve, reject) => {
    const task = uploadBytesResumable(sref(storage, path), blob, { contentType: 'application/octet-stream' });
    task.on('state_changed', (s) => onProgress(s.bytesTransferred / Math.max(1, s.totalBytes)), reject, () => resolve());
  });
  return { path, name: file.name, size: file.size, mime: file.type || 'application/octet-stream', secret, ...(dims ?? {}) };
}

const fileCache = new Map<string, Promise<Blob>>();

export function fetchFile(ref: FileRef): Promise<Blob> {
  let p = fileCache.get(ref.path);
  if (!p) {
    p = getBytes(sref(storage, ref.path)).then((data) => decryptFile(data, ref.secret, ref.mime));
    p.catch(() => fileCache.delete(ref.path));
    fileCache.set(ref.path, p);
  }
  return p;
}
