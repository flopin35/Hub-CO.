import {
  arrayRemove,
  arrayUnion,
  collection,
  deleteDoc,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
  type DocumentData,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ROLE_RANK, can, type Role } from '@shared/roles';
import { hasAccess, type CompanyPlan } from '@shared/billing';
import { db } from '../lib/firebase';
import { KeyRing } from '../lib/keyring';
import { fingerprintOf, keyCommitment, newChannelKey, wrapChannelKey, wrapContext } from '../lib/crypto';
import type { Channel, ChannelKind, Company, Member } from '../lib/types';
import { useSession } from './session';

function ms(v: unknown): number | undefined {
  if (v && typeof v === 'object' && 'toMillis' in v) return (v as { toMillis(): number }).toMillis();
  if (typeof v === 'number') return v;
  return undefined;
}

function toChannel(d: QueryDocumentSnapshot<DocumentData>): Channel {
  const x = d.data();
  return {
    id: d.id,
    kind: x.kind,
    name: x.name,
    topic: x.topic,
    memberIds: x.memberIds ?? [],
    createdBy: x.createdBy,
    keyVersion: x.keyVersion ?? 0,
    rekeyNeeded: !!x.rekeyNeeded,
    lastMessageAt: ms(x.lastMessageAt),
    archived: !!x.archived,
  };
}

function toPlan(p: Record<string, unknown> | undefined): CompanyPlan {
  return {
    status: (p?.status as CompanyPlan['status']) ?? 'expired',
    planId: (p?.planId as CompanyPlan['planId']) ?? null,
    trialEndsAt: ms(p?.trialEndsAt) ?? 0,
    currentPeriodEnd: ms(p?.currentPeriodEnd) ?? null,
    cancelAtPeriodEnd: !!p?.cancelAtPeriodEnd,
    renewal: p?.renewal === 'manual' ? 'manual' : 'auto',
  };
}

export function dmId(a: string, b: string) {
  const [x, y] = [a, b].sort();
  return `dm_${x}_${y}`;
}

interface Workspace {
  companyId: string;
  company: Company | null;
  members: Map<string, Member>;
  me: Member | null;
  role: Role | null;
  channels: Channel[];
  ready: boolean;
  missing: boolean;
  keyring: KeyRing | null;
  keyVersion: number; // bumps when keys arrive, so views re-decrypt
  reads: Map<string, number>;
  canSend: boolean;
  isOnline(uid: string): boolean;
  channelLabel(ch: Channel): string;
  createChannel(input: { name: string; topic: string; kind: Exclude<ChannelKind, 'dm'>; memberIds: string[] }): Promise<string>;
  openDm(uid: string): Promise<string>;
  joinChannel(id: string): Promise<void>;
  leaveChannel(id: string): Promise<void>;
  addToChannel(id: string, uids: string[]): Promise<void>;
  markRead(id: string): void;
  muted: Set<string>;
  toggleMute(id: string): Promise<void>;
  markAllRead(): void;
}

const Ctx = createContext<Workspace | null>(null);

export function useWorkspace(): Workspace {
  const w = useContext(Ctx);
  if (!w) throw new Error('WorkspaceProvider missing');
  return w;
}

const ONLINE_WINDOW = 5 * 60_000;

export function WorkspaceProvider({ companyId, children }: { companyId: string; children: ReactNode }) {
  const { user, identity } = useSession();
  const uid = user!.uid;
  const [company, setCompany] = useState<Company | null>(null);
  const [missing, setMissing] = useState(false);
  const [rawMembers, setMembers] = useState<Map<string, Member>>(new Map());
  const [emails, setEmails] = useState<Map<string, string>>(new Map());
  const [membersReady, setMembersReady] = useState(false);
  const [publicChannels, setPublicChannels] = useState<Channel[]>([]);
  const [myChannels, setMyChannels] = useState<Channel[]>([]);
  const [channelsReady, setChannelsReady] = useState(false);
  const [reads, setReads] = useState<Map<string, number>>(new Map());
  const [muted, setMuted] = useState<Set<string>>(new Set());
  const [now, setNow] = useState(() => Date.now());

  const [keyring, setKeyring] = useState<KeyRing | null>(null);
  useEffect(() => {
    if (!identity) return;
    const k = new KeyRing(companyId, uid, identity);
    setKeyring(k);
    return () => {
      k.dispose();
      setKeyring(null);
    };
  }, [companyId, uid, identity]);

  const [keyVersion, setKeyVersion] = useState(0);
  useEffect(() => keyring?.subscribe(() => setKeyVersion((v) => v + 1)), [keyring]);

  useEffect(() => {
    setCompany(null);
    setMissing(false);
    return onSnapshot(
      doc(db, 'companies', companyId),
      (s) => {
        if (!s.exists()) return setMissing(true);
        const d = s.data();
        setCompany({ id: s.id, name: d.name, ownerId: d.ownerId, plan: toPlan(d.plan) });
      },
      () => setMissing(true),
    );
  }, [companyId]);

  useEffect(() => {
    setMembersReady(false);
    const fps = new Map<string, string>(); // public key -> fingerprint
    let latest = 0;
    let stop = false;
    const unsub = onSnapshot(
      collection(db, 'companies', companyId, 'members'),
      async (snap) => {
        const turn = ++latest;
        // Safety numbers must come from the key itself. If we showed the fingerprint the
        // server sent, it could swap someone's key and the numbers would still match.
        const keys = snap.docs.map((d) => d.get('publicKey') as unknown).filter((k): k is string => typeof k === 'string' && !!k && !fps.has(k));
        for (const k of keys) fps.set(k, await fingerprintOf(k));
        if (stop || turn !== latest) return;
        const m = new Map<string, Member>();
        snap.forEach((d) => {
          const x = d.data();
          const fp = fps.get(x.publicKey) ?? '';
          const keyInvalid = !!x.publicKey && fp !== x.publicKeyFp;
          m.set(d.id, {
            uid: d.id,
            role: x.role,
            displayName: x.displayName || 'Member',
            email: x.email ?? '',
            title: x.title,
            publicKey: keyInvalid ? '' : x.publicKey,
            publicKeyFp: fp,
            keyInvalid,
            lastActive: ms(x.lastActive),
            joinedAt: ms(x.joinedAt),
          });
        });
        setMembers(m);
        setMembersReady(true);
      },
      () => setMissing(true),
    );
    return () => {
      stop = true;
      unsub();
    };
  }, [companyId]);

  const myRole = rawMembers.get(uid)?.role ?? null;
  const seesEmails = !!myRole && ROLE_RANK[myRole] >= ROLE_RANK.manager;

  // Email addresses live apart from profiles; managers and up can read them all.
  useEffect(() => {
    setEmails(new Map());
    if (!myRole) return;
    const put = (e: unknown) => typeof e === 'string' && !!e;
    if (seesEmails) {
      return onSnapshot(
        collection(db, 'companies', companyId, 'memberEmails'),
        (snap) => {
          const m = new Map<string, string>();
          snap.forEach((d) => put(d.get('email')) && m.set(d.id, d.get('email')));
          setEmails(m);
        },
        () => undefined,
      );
    }
    return onSnapshot(
      doc(db, 'companies', companyId, 'memberEmails', uid),
      (d) => setEmails(new Map(put(d.get('email')) ? [[uid, d.get('email') as string]] : [])),
      () => undefined,
    );
  }, [companyId, uid, myRole, seesEmails]);

  const members = useMemo(() => {
    if (!emails.size) return rawMembers;
    const m = new Map<string, Member>();
    for (const [id, x] of rawMembers) m.set(id, emails.has(id) ? { ...x, email: emails.get(id)! } : x);
    return m;
  }, [rawMembers, emails]);

  const me = members.get(uid) ?? null;
  const role = me?.role ?? null;
  const isGuest = role === 'guest';

  useEffect(() => {
    if (!role) return;
    setChannelsReady(false);
    const col = collection(db, 'companies', companyId, 'channels');
    const unsubs = [
      onSnapshot(query(col, where('memberIds', 'array-contains', uid)), (snap) => {
        setMyChannels(snap.docs.map(toChannel));
        setChannelsReady(true);
      }),
    ];
    if (!isGuest) {
      unsubs.push(onSnapshot(query(col, where('kind', '==', 'public')), (snap) => setPublicChannels(snap.docs.map(toChannel)), () => undefined));
    } else {
      setPublicChannels([]);
    }
    return () => unsubs.forEach((u) => u());
  }, [companyId, uid, role, isGuest]);

  useEffect(
    () =>
      onSnapshot(
        collection(db, 'companies', companyId, 'members', uid, 'reads'),
        (snap) => {
          const m = new Map<string, number>();
          snap.forEach((d) => m.set(d.id, ms(d.get('at')) ?? Date.now()));
          setReads(m);
        },
        () => undefined,
      ),
    [companyId, uid],
  );

  const channels = useMemo(() => {
    const byId = new Map<string, Channel>();
    for (const c of publicChannels) byId.set(c.id, c);
    for (const c of myChannels) byId.set(c.id, c);
    return [...byId.values()];
  }, [publicChannels, myChannels]);

  useEffect(() => {
    if (keyring && membersReady && channelsReady) keyring.sync(channels, members);
  }, [keyring, channels, members, membersReady, channelsReady]);

  // Presence: bump lastActive while the app is visible.
  useEffect(() => {
    if (!me) return;
    const ref = doc(db, 'companies', companyId, 'members', uid);
    const ping = () => {
      if (document.visibilityState === 'visible') updateDoc(ref, { lastActive: serverTimestamp() }).catch(() => undefined);
    };
    ping();
    const t = setInterval(ping, 120_000);
    document.addEventListener('visibilitychange', ping);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', ping);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [companyId, uid, !!me]);

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const isOnline = useCallback((id: string) => {
    const m = members.get(id);
    return !!m?.lastActive && now - m.lastActive < ONLINE_WINDOW;
  }, [members, now]);

  const channelLabel = useCallback(
    (ch: Channel) => {
      if (ch.kind !== 'dm') return ch.name;
      const other = ch.memberIds.find((u) => u !== uid) ?? uid;
      return members.get(other)?.displayName ?? 'Former member';
    },
    [members, uid],
  );

  const wrapFor = useCallback(
    async (channelId: string, key: CryptoKey, memberIds: string[]) => {
      const out: { uid: string; fp: string; wrapped: Awaited<ReturnType<typeof wrapChannelKey>> }[] = [];
      for (const id of memberIds) {
        const m = members.get(id);
        if (!m?.publicKey) continue;
        out.push({
          uid: id,
          fp: m.publicKeyFp,
          wrapped: await wrapChannelKey(key, { uid, keys: identity! }, m.publicKey, wrapContext(companyId, channelId, 1, id)),
        });
      }
      return out;
    },
    [members, uid, identity, companyId],
  );

  const createChannel = useCallback<Workspace['createChannel']>(
    async ({ name, topic, kind, memberIds }) => {
      const ref = doc(collection(db, 'companies', companyId, 'channels'));
      const ids = [...new Set([uid, ...memberIds])];
      const key = await newChannelKey();
      const wraps = await wrapFor(ref.id, key, ids);
      const batch = writeBatch(db);
      batch.set(ref, {
        kind,
        name,
        ...(topic ? { topic } : {}),
        memberIds: ids,
        createdBy: uid,
        createdAt: serverTimestamp(),
        keyVersion: 1,
        rekeyNeeded: false,
        keyCommits: { '1': await keyCommitment(key, companyId, ref.id, 1) },
      });
      for (const w of wraps) batch.set(doc(ref, 'keys', w.uid), { recipientFp: w.fp, versions: { '1': w.wrapped } });
      keyring?.remember(ref.id, 1, key);
      await batch.commit();
      return ref.id;
    },
    [companyId, uid, wrapFor, keyring],
  );

  const openDm = useCallback<Workspace['openDm']>(
    async (other) => {
      const id = dmId(uid, other);
      if (channels.some((c) => c.id === id)) return id;
      const ref = doc(db, 'companies', companyId, 'channels', id);
      const existing = await getDoc(ref).catch(() => null);
      if (existing?.exists()) return id;
      const ids = [uid, other].sort();
      const key = await newChannelKey();
      const wraps = await wrapFor(id, key, ids);
      const batch = writeBatch(db);
      batch.set(ref, { kind: 'dm', name: 'dm', memberIds: ids, createdBy: uid, createdAt: serverTimestamp(), keyVersion: 1, rekeyNeeded: false, keyCommits: { '1': await keyCommitment(key, companyId, id, 1) } });
      for (const w of wraps) batch.set(doc(ref, 'keys', w.uid), { recipientFp: w.fp, versions: { '1': w.wrapped } });
      keyring?.remember(id, 1, key);
      await batch.commit();
      return id;
    },
    [uid, channels, companyId, wrapFor, keyring],
  );

  const joinChannel = useCallback(
    async (id: string) => {
      await updateDoc(doc(db, 'companies', companyId, 'channels', id), { memberIds: arrayUnion(uid) });
    },
    [companyId, uid],
  );

  const leaveChannel = useCallback(
    async (id: string) => {
      const ch = channels.find((c) => c.id === id);
      await updateDoc(doc(db, 'companies', companyId, 'channels', id), {
        memberIds: arrayRemove(uid),
        ...(ch?.kind === 'private' ? { rekeyNeeded: true } : {}),
      });
    },
    [companyId, uid, channels],
  );

  const addToChannel = useCallback(
    async (id: string, uids: string[]) => {
      // The rules accept up to five new people per change.
      for (let i = 0; i < uids.length; i += 5) {
        await updateDoc(doc(db, 'companies', companyId, 'channels', id), { memberIds: arrayUnion(...uids.slice(i, i + 5)) });
      }
    },
    [companyId],
  );

  const lastMark = useRef(new Map<string, number>());
  const trailing = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const markRead = useCallback(
    (id: string) => {
      setReads((r) => (Date.now() - (r.get(id) ?? 0) > 500 ? new Map(r).set(id, Date.now()) : r));
      const write = () => {
        lastMark.current.set(id, Date.now());
        setDoc(doc(db, 'companies', companyId, 'members', uid, 'reads', id), { at: serverTimestamp() }).catch(() => undefined);
      };
      const since = Date.now() - (lastMark.current.get(id) ?? 0);
      clearTimeout(trailing.current.get(id));
      if (since > 3000) write();
      else trailing.current.set(id, setTimeout(write, 3000 - since));
    },
    [companyId, uid],
  );

  useEffect(
    () =>
      onSnapshot(
        collection(db, 'companies', companyId, 'members', uid, 'mutes'),
        (snap) => setMuted(new Set(snap.docs.map((d) => d.id))),
        () => undefined,
      ),
    [companyId, uid],
  );

  const toggleMute = useCallback(
    async (id: string) => {
      const ref = doc(db, 'companies', companyId, 'members', uid, 'mutes', id);
      if (muted.has(id)) await deleteDoc(ref);
      else await setDoc(ref, { at: serverTimestamp() });
    },
    [companyId, uid, muted],
  );

  const markAllRead = useCallback(() => {
    for (const c of myChannels) if (c.lastMessageAt && c.lastMessageAt > (reads.get(c.id) ?? 0) + 1000) markRead(c.id);
  }, [myChannels, reads, markRead]);

  const value = useMemo<Workspace>(
    () => ({
      companyId,
      company,
      members,
      me,
      role,
      channels,
      ready: !!company && membersReady && (channelsReady || !role),
      missing: missing || (membersReady && !me),
      keyring,
      keyVersion,
      reads,
      canSend: hasAccess(company?.plan, now),
      isOnline,
      channelLabel,
      createChannel,
      openDm,
      joinChannel,
      leaveChannel,
      addToChannel,
      muted,
      toggleMute,
      markAllRead,
      markRead,
    }),
    [companyId, company, members, me, role, channels, membersReady, channelsReady, missing, keyring, keyVersion, reads, now, isOnline, channelLabel, createChannel, openDm, joinChannel, leaveChannel, addToChannel, markRead, muted, toggleMute, markAllRead],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCan() {
  const { role } = useWorkspace();
  return useCallback((p: Parameters<typeof can>[1]) => can(role, p), [role]);
}
