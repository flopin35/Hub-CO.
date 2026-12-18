import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from 'firebase/firestore';
import { db } from './firebase';
import { isPlayBuild } from './platform';

/** A random id for this browser or app install, kept across sign-ins. */
export function deviceId(): string {
  let id = localStorage.getItem('hubco-device-id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('hubco-device-id', id);
  }
  return id;
}

/** A short, human description such as "Chrome on Windows" or "Hub CO app on Android". */
export function deviceLabel(ua = navigator.userAgent): string {
  const os = /Android/i.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/i.test(ua)
      ? 'iPhone or iPad'
      : /Windows/i.test(ua)
        ? 'Windows'
        : /Mac OS X|Macintosh/i.test(ua)
          ? 'Mac'
          : /CrOS/i.test(ua)
            ? 'Chromebook'
            : /Linux/i.test(ua)
              ? 'Linux'
              : 'another device';
  if (isPlayBuild()) return `Hub CO app on ${os}`;
  const browser = /Edg\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /SamsungBrowser/.test(ua)
        ? 'Samsung Internet'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Chrome\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'A browser';
  const installed = typeof matchMedia === 'function' && matchMedia('(display-mode: standalone)').matches;
  return `${browser}${installed ? ' (installed)' : ''} on ${os}`;
}

export interface SessionInfo {
  id: string;
  label: string;
  lastSeen: number;
  createdAt: number;
  current: boolean;
}

const TOUCH_EVERY = 30 * 60_000;
let lastTouch = 0;

/** Records that this device is signed in and in use. Cheap: at most every 30 minutes. */
export async function touchSession(uid: string, force = false) {
  if (!force && Date.now() - lastTouch < TOUCH_EVERY) return;
  lastTouch = Date.now();
  const ref = doc(db, 'users', uid, 'sessions', deviceId());
  await setDoc(ref, { label: deviceLabel(), lastSeen: serverTimestamp() }, { merge: true }).catch(() => undefined);
}

export async function forgetSession(uid: string) {
  lastTouch = 0;
  await deleteDoc(doc(db, 'users', uid, 'sessions', deviceId())).catch(() => undefined);
}

export function watchSessions(uid: string, cb: (list: SessionInfo[]) => void) {
  const me = deviceId();
  return onSnapshot(
    collection(db, 'users', uid, 'sessions'),
    (snap) =>
      cb(
        snap.docs
          .map((d) => ({
            id: d.id,
            label: String(d.get('label') ?? 'A device'),
            lastSeen: d.get('lastSeen')?.toMillis?.() ?? Date.now(),
            createdAt: d.get('createdAt')?.toMillis?.() ?? 0,
            current: d.id === me,
          }))
          .sort((a, b) => Number(b.current) - Number(a.current) || b.lastSeen - a.lastSeen),
      ),
    () => cb([]),
  );
}
