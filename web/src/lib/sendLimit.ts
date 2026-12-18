import { doc, getDocFromServer, onSnapshot, serverTimestamp, Timestamp, type DocumentReference, type WriteBatch } from 'firebase/firestore';
import { db } from './firebase';

/**
 * Every message is written together with a small per-person counter
 * (members/{uid}/limits/send). The security rules only accept a message when
 * the counter moves forward in the same write, which caps everyone at 60
 * messages a minute and stops scripted flooding.
 *
 * This keeps a local copy of the counter so sends stay instant: only the first
 * message of each minute waits for the server to confirm the new window.
 */
const WINDOW = 60_000;
const MAX = 60;

export class SendLimitError extends Error {
  constructor() {
    super('You are sending messages very quickly. Wait a few seconds and try again.');
    this.name = 'SendLimitError';
  }
}

class Counter {
  private start: Timestamp | null = null;
  private n = 0;
  private opening: Promise<unknown> | null = null;
  private skew = 0; // server time minus local time, learned from our own writes
  private ready: Promise<void>;
  readonly ref: DocumentReference;

  constructor(cid: string, uid: string) {
    this.ref = doc(db, 'companies', cid, 'members', uid, 'limits', 'send');
    let loaded: () => void = () => undefined;
    // Wait briefly for the saved counter on the first send after a reload; offline, go ahead.
    this.ready = Promise.race([new Promise<void>((r) => (loaded = r)), new Promise<void>((r) => setTimeout(r, 2500))]);
    onSnapshot(
      this.ref,
      (snap) => {
        if (!snap.metadata.fromCache) loaded();
        if (snap.metadata.hasPendingWrites) return;
        const d = snap.data() as { start?: Timestamp; n?: number; last?: Timestamp } | undefined;
        if (!d?.start) return;
        // Snapshots can lag behind sends we already counted; never move backwards.
        if (this.start && d.start.isEqual(this.start)) this.n = Math.max(this.n, d.n ?? 0);
        else if (!this.start || d.start.toMillis() > this.start.toMillis()) {
          this.start = d.start;
          this.n = d.n ?? 0;
        }
      },
      () => undefined,
    );
  }

  private now() {
    return Date.now() + this.skew;
  }

  private async refresh() {
    const snap = await getDocFromServer(this.ref).catch(() => null);
    const d = snap?.data() as { start?: Timestamp; n?: number; last?: Timestamp } | undefined;
    this.start = d?.start ?? null;
    this.n = d?.n ?? 0;
    if (d?.last) this.skew = d.last.toMillis() - Date.now();
  }

  /** Adds the counter update to the batch and returns a function to call with the commit. */
  private async stage(batch: WriteBatch, forceNew: boolean | null): Promise<(commit: Promise<void>) => void> {
    await this.ready;
    if (this.opening) await this.opening.catch(() => undefined);
    // Right at the edge of a window the server could see either side of it, so
    // wait the fraction of a second it takes to be sure.
    const edge = this.start ? WINDOW + 300 - (this.now() - this.start.toMillis()) : 0;
    if (forceNew === null && edge > 0 && edge <= 1000) await new Promise((r) => setTimeout(r, edge));
    const inWindow = this.start && this.now() - this.start.toMillis() < WINDOW - 700;
    const useNext = forceNew === null ? !!inWindow : !forceNew;
    if (useNext && this.start) {
      if (this.n >= MAX) throw new SendLimitError();
      this.n += 1;
      batch.set(this.ref, { start: this.start, n: this.n, last: serverTimestamp() });
      return () => undefined;
    }
    batch.set(this.ref, { start: serverTimestamp(), n: 1, last: serverTimestamp() });
    this.start = null;
    this.n = 1;
    return (commit) => {
      const sentAt = Date.now();
      const opening = commit
        .then(async () => {
          await this.refresh();
          if (this.start) this.skew = this.start.toMillis() - sentAt;
        })
        .catch(() => undefined)
        .finally(() => {
          if (this.opening === opening) this.opening = null;
        });
      this.opening = opening;
    };
  }

  /**
   * Builds a batch with build(), adds the counter, and commits. If another tab
   * or a clock difference made the counter guess wrong, refreshes and retries once.
   */
  async commit(build: (batch: WriteBatch) => void, makeBatch: () => WriteBatch) {
    for (let attempt = 0; attempt < 2; attempt++) {
      const batch = makeBatch();
      build(batch);
      const forceNew = attempt === 0 ? null : !(this.start && this.now() - this.start.toMillis() < WINDOW);
      const after = await this.stage(batch, forceNew);
      const commit = batch.commit();
      after(commit);
      try {
        await commit;
        return;
      } catch (e) {
        if ((e as { code?: string }).code !== 'permission-denied' || attempt === 1) throw e;
        console.debug('send counter out of step, retrying');
        await this.refresh();
      }
    }
  }
}

const counters = new Map<string, Counter>();

export function sendCounter(cid: string, uid: string): Counter {
  const key = `${cid}/${uid}`;
  let c = counters.get(key);
  if (!c) counters.set(key, (c = new Counter(cid, uid)));
  return c;
}
