// Keeps the unlocked (non-extractable) identity key in IndexedDB so the user
// does not have to type their password again on this device.
import type { IdentityKeys } from './crypto';

const DB = 'hubco-keys';
const STORE = 'identity';

function db(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function tx<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return db().then(
    (d) =>
      new Promise<T>((resolve, reject) => {
        const t = d.transaction(STORE, mode);
        const r = fn(t.objectStore(STORE));
        t.oncomplete = () => resolve(r.result);
        t.onerror = () => reject(t.error);
      }),
  );
}

export async function saveIdentity(uid: string, keys: IdentityKeys): Promise<void> {
  try {
    await tx('readwrite', (s) => s.put(keys, uid));
  } catch {
    // Private browsing can block IndexedDB. The key then lives only in memory.
  }
}

export async function loadIdentity(uid: string): Promise<IdentityKeys | null> {
  try {
    const k = await tx<IdentityKeys | undefined>('readonly', (s) => s.get(uid));
    return k ?? null;
  } catch {
    return null;
  }
}

export async function forgetIdentity(uid: string): Promise<void> {
  try {
    await tx('readwrite', (s) => s.delete(uid));
  } catch {
    /* ignore */
  }
}
