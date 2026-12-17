import { collection, doc, onSnapshot, runTransaction, setDoc, type Unsubscribe } from 'firebase/firestore';
import { db } from './firebase';
import { newChannelKey, unwrapChannelKey, wrapChannelKey, wrapContext, type IdentityKeys, type WrappedKey } from './crypto';
import type { Channel, KeyDoc, Member } from './types';

/**
 * Holds channel keys for one company and keeps them flowing to everyone who
 * should have them.
 *
 * Key distribution is done by members' own devices ("healing"): whenever a
 * member is missing a key, or published a new identity key after a password
 * reset, any online teammate who holds the key wraps it for them. When someone
 * leaves a private channel, the next teammate online rotates to a fresh key.
 */
export class KeyRing {
  private keys = new Map<string, Map<number, CryptoKey>>();
  private docs = new Map<string, Map<string, KeyDoc>>();
  private subs = new Map<string, Unsubscribe>();
  private channels = new Map<string, Channel>();
  private members = new Map<string, Member>();
  private listeners = new Set<() => void>();
  private healTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private healing = new Set<string>();
  private failedUnwrap = new Set<string>();
  private loaded = new Set<string>();
  private disposed = false;

  readonly companyId: string;
  readonly uid: string;
  readonly identity: IdentityKeys;

  constructor(companyId: string, uid: string, identity: IdentityKeys) {
    this.companyId = companyId;
    this.uid = uid;
    this.identity = identity;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    this.listeners.forEach((f) => f());
  }

  dispose() {
    this.disposed = true;
    this.subs.forEach((u) => u());
    this.subs.clear();
    this.healTimers.forEach((t) => clearTimeout(t));
    this.listeners.clear();
  }

  /** Call whenever the channel list or member list changes. */
  sync(channels: Channel[], members: Map<string, Member>) {
    this.members = members;
    const mine = channels.filter((c) => c.memberIds.includes(this.uid));
    const ids = new Set(mine.map((c) => c.id));
    for (const [id, unsub] of this.subs) {
      if (!ids.has(id)) {
        unsub();
        this.subs.delete(id);
        this.docs.delete(id);
        this.loaded.delete(id);
      }
    }
    for (const ch of mine) {
      const prev = this.channels.get(ch.id);
      this.channels.set(ch.id, ch);
      if (!this.subs.has(ch.id)) {
        this.subs.set(
          ch.id,
          onSnapshot(
            collection(db, 'companies', this.companyId, 'channels', ch.id, 'keys'),
            (snap) => {
              const m = new Map<string, KeyDoc>();
              snap.forEach((d) => m.set(d.id, d.data() as KeyDoc));
              this.docs.set(ch.id, m);
              this.loaded.add(ch.id);
              void this.unwrapMine(ch.id).then(() => this.scheduleHeal(ch.id));
            },
            () => undefined,
          ),
        );
      } else if (!prev || prev.keyVersion !== ch.keyVersion || prev.rekeyNeeded !== ch.rekeyNeeded || prev.memberIds.join() !== ch.memberIds.join()) {
        this.scheduleHeal(ch.id);
      }
    }
    // Members' keys may have changed (password reset), so re-check everything.
    for (const ch of mine) this.scheduleHeal(ch.id);
  }

  has(channelId: string, version: number): boolean {
    return !!this.keys.get(channelId)?.get(version);
  }

  get(channelId: string, version: number): CryptoKey | undefined {
    return this.keys.get(channelId)?.get(version);
  }

  /** The key new messages should use, or null if this device does not have it yet. */
  current(channelId: string): { version: number; key: CryptoKey } | null {
    const ch = this.channels.get(channelId);
    if (!ch || ch.keyVersion < 1) return null;
    const key = this.get(channelId, ch.keyVersion);
    return key ? { version: ch.keyVersion, key } : null;
  }

  isLoaded(channelId: string) {
    return this.loaded.has(channelId);
  }

  /** Adds a key we created ourselves (new channel) without waiting for the round trip. */
  remember(channelId: string, version: number, key: CryptoKey) {
    let m = this.keys.get(channelId);
    if (!m) this.keys.set(channelId, (m = new Map()));
    m.set(version, key);
    this.emit();
  }

  private async unwrapMine(channelId: string) {
    const mine = this.docs.get(channelId)?.get(this.uid);
    if (!mine || mine.recipientFp !== this.identity.fingerprint) return;
    let m = this.keys.get(channelId);
    if (!m) this.keys.set(channelId, (m = new Map()));
    let changed = false;
    for (const [v, wrapped] of Object.entries(mine.versions ?? {})) {
      const version = Number(v);
      const tag = `${channelId}/${v}/${wrapped.ct.slice(0, 16)}`;
      if (m.has(version) || this.failedUnwrap.has(tag)) continue;
      try {
        m.set(version, await unwrapChannelKey(wrapped, this.identity, wrapContext(this.companyId, channelId, version, this.uid)));
        changed = true;
      } catch {
        this.failedUnwrap.add(tag);
      }
    }
    if (changed) this.emit();
    else this.emit(); // loaded state changed
  }

  private scheduleHeal(channelId: string) {
    if (this.disposed) return;
    clearTimeout(this.healTimers.get(channelId));
    // Jitter so that many online teammates do not all do the same work at once.
    const delay = 150 + Math.random() * 900;
    this.healTimers.set(
      channelId,
      setTimeout(() => void this.heal(channelId), delay),
    );
  }

  private async heal(channelId: string) {
    if (this.disposed || this.healing.has(channelId) || !this.loaded.has(channelId)) return;
    const ch = this.channels.get(channelId);
    if (!ch || !ch.memberIds.includes(this.uid)) return;
    this.healing.add(channelId);
    try {
      if (ch.keyVersion === 0 || ch.rekeyNeeded) {
        await this.rotate(ch);
        return;
      }
      await this.shareMissing(ch);
    } catch (e) {
      // Another device probably won the race. The listeners will bring the result.
      console.debug('key heal skipped', channelId, e);
    } finally {
      this.healing.delete(channelId);
    }
  }

  private async shareMissing(ch: Channel) {
    const held = this.keys.get(ch.id);
    if (!held || !held.size) return;
    const docs = this.docs.get(ch.id) ?? new Map<string, KeyDoc>();
    for (const uid of ch.memberIds) {
      const member = this.members.get(uid);
      if (!member?.publicKey || !member.publicKeyFp) continue;
      const existing = docs.get(uid);
      const fresh = !existing || existing.recipientFp !== member.publicKeyFp;
      const versions: Record<string, WrappedKey> = {};
      for (const [v, key] of held) {
        if (fresh || !existing.versions?.[String(v)]) {
          versions[String(v)] = await wrapChannelKey(key, { uid: this.uid, keys: this.identity }, member.publicKey, wrapContext(this.companyId, ch.id, v, uid));
        }
      }
      if (!Object.keys(versions).length) continue;
      const ref = doc(db, 'companies', this.companyId, 'channels', ch.id, 'keys', uid);
      if (fresh) {
        await setDoc(ref, { recipientFp: member.publicKeyFp, versions });
      } else {
        await setDoc(ref, { recipientFp: member.publicKeyFp, versions }, { merge: true });
      }
    }
  }

  private async rotate(ch: Channel) {
    const key = await newChannelKey();
    let newVersion = 0;
    await runTransaction(db, async (tx) => {
      const ref = doc(db, 'companies', this.companyId, 'channels', ch.id);
      const snap = await tx.get(ref);
      const cur = snap.data() as Omit<Channel, 'id'> | undefined;
      if (!cur || !(cur.keyVersion === 0 || cur.rekeyNeeded) || !cur.memberIds.includes(this.uid)) throw new Error('no rotation needed');
      newVersion = cur.keyVersion + 1;
      const keyDocs = await Promise.all(cur.memberIds.map((u) => tx.get(doc(db, 'companies', this.companyId, 'channels', ch.id, 'keys', u))));
      tx.update(ref, { keyVersion: newVersion, rekeyNeeded: false });
      for (let i = 0; i < cur.memberIds.length; i++) {
        const uid = cur.memberIds[i];
        const member = this.members.get(uid);
        if (!member?.publicKey) continue;
        const wrapped = await wrapChannelKey(key, { uid: this.uid, keys: this.identity }, member.publicKey, wrapContext(this.companyId, ch.id, newVersion, uid));
        const existing = keyDocs[i].data() as KeyDoc | undefined;
        const sameFp = existing && existing.recipientFp === member.publicKeyFp;
        tx.set(keyDocs[i].ref, {
          recipientFp: member.publicKeyFp,
          versions: { ...(sameFp ? existing.versions : {}), [String(newVersion)]: wrapped },
        });
      }
    });
    this.remember(ch.id, newVersion, key);
  }
}
