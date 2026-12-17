import { doc, serverTimestamp, setDoc } from 'firebase/firestore';
import { useEffect } from 'react';
import { app, db, usingEmulators } from './firebase';
import { useSession } from '../state/session';

const VAPID = import.meta.env.VITE_FIREBASE_VAPID_KEY as string | undefined;

export function pushSupported() {
  return 'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window && !!VAPID && !usingEmulators;
}

function deviceId() {
  let id = localStorage.getItem('hubco-device-id');
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem('hubco-device-id', id);
  }
  return id;
}

/** Registers this device for push. Notifications never contain message text. */
export async function enablePush(uid: string): Promise<boolean> {
  if (!pushSupported()) return false;
  const perm = Notification.permission === 'default' ? await Notification.requestPermission() : Notification.permission;
  if (perm !== 'granted') return false;
  const { getMessaging, getToken, isSupported } = await import('firebase/messaging');
  if (!(await isSupported())) return false;
  const reg = await navigator.serviceWorker.ready;
  const token = await getToken(getMessaging(app), { vapidKey: VAPID, serviceWorkerRegistration: reg });
  if (!token) return false;
  await setDoc(doc(db, 'users', uid, 'devices', deviceId()), {
    token,
    enabled: true,
    platform: /android/i.test(navigator.userAgent) ? 'android' : /iphone|ipad/i.test(navigator.userAgent) ? 'ios' : 'web',
    updatedAt: serverTimestamp(),
  });
  return true;
}

export async function disablePush(uid: string) {
  await setDoc(doc(db, 'users', uid, 'devices', deviceId()), { token: '', enabled: false, platform: 'web', updatedAt: serverTimestamp() });
}

/** Keeps the token fresh once the user has opted in. */
export function usePush(companyId: string) {
  const { user } = useSession();
  useEffect(() => {
    if (!user || !pushSupported() || Notification.permission !== 'granted') return;
    if (localStorage.getItem('hubco-push') === 'off') return;
    enablePush(user.uid).catch(() => undefined);
  }, [user, companyId]);
}
