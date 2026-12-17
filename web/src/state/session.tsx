import {
  EmailAuthProvider,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reauthenticateWithCredential,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signOut as fbSignOut,
  updatePassword,
  updateProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, getDocs, collection, onSnapshot, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { auth, db } from '../lib/firebase';
import { WrongPasswordError, createIdentity, openIdentity, resealIdentity, type IdentityKeys } from '../lib/crypto';
import { forgetIdentity, loadIdentity, saveIdentity } from '../lib/keystore';
import type { UserDoc } from '../lib/types';

type Status = 'loading' | 'signedOut' | 'needsUnlock' | 'ready';

interface Session {
  status: Status;
  user: User | null;
  profile: UserDoc | null;
  identity: IdentityKeys | null;
  signUp(name: string, email: string, password: string): Promise<void>;
  signIn(email: string, password: string): Promise<void>;
  unlock(password: string): Promise<void>;
  /** After a password reset the old key cannot be opened. Start fresh on this account. */
  replaceIdentity(password: string): Promise<void>;
  changePassword(current: string, next: string): Promise<void>;
  updateName(name: string): Promise<void>;
  signOut(): Promise<void>;
}

const Ctx = createContext<Session | null>(null);

export function useSession(): Session {
  const s = useContext(Ctx);
  if (!s) throw new Error('SessionProvider missing');
  return s;
}

export class KeyMismatchError extends Error {
  constructor() {
    super('Your password changed since your message key was created.');
  }
}

export function SessionProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [profile, setProfile] = useState<UserDoc | null | undefined>(undefined);
  const [identity, setIdentity] = useState<IdentityKeys | null>(null);
  const [localChecked, setLocalChecked] = useState(false);
  const pendingPassword = useRef<string | null>(null);

  useEffect(
    () =>
      onAuthStateChanged(auth, (u) => {
        setUser(u);
        setAuthReady(true);
        if (!u) {
          setProfile(null);
          setIdentity(null);
          setLocalChecked(true);
        }
      }),
    [],
  );

  // Profile listener.
  useEffect(() => {
    if (!user) return;
    setProfile(undefined);
    return onSnapshot(
      doc(db, 'users', user.uid),
      (s) => setProfile(s.exists() ? (s.data() as UserDoc) : null),
      () => setProfile(null),
    );
  }, [user]);

  // Device key: use the one stored on this device if it still matches the account.
  useEffect(() => {
    if (!user || profile === undefined) return;
    if (identity && profile && identity.publicJwk === profile.publicKey) return;
    let stop = false;
    setLocalChecked(false);
    (async () => {
      const local = await loadIdentity(user.uid);
      if (stop) return;
      if (local && profile && local.publicJwk === profile.publicKey) {
        setIdentity(local);
      } else if (profile && pendingPassword.current) {
        try {
          const keys = await openIdentity(profile.keyBackup, profile.publicKey, pendingPassword.current);
          await saveIdentity(user.uid, keys);
          if (!stop) setIdentity(keys);
        } catch {
          /* falls through to the unlock screen */
        }
      } else {
        setIdentity(null);
      }
      pendingPassword.current = null;
      if (!stop) setLocalChecked(true);
    })();
    return () => {
      stop = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user, profile]);

  const status: Status = !authReady
    ? 'loading'
    : !user
      ? 'signedOut'
      : profile === undefined || !localChecked
        ? 'loading'
        : identity && profile
          ? 'ready'
          : 'needsUnlock';

  const publishKey = useCallback(async (u: User, keys: IdentityKeys, prof: UserDoc | null, backup: UserDoc['keyBackup']) => {
    const data: UserDoc = {
      displayName: prof?.displayName || u.displayName || u.email?.split('@')[0] || 'New member',
      email: u.email ?? '',
      publicKey: keys.publicJwk,
      publicKeyFp: keys.fingerprint,
      keyBackup: backup,
      companyIds: prof?.companyIds ?? [],
    };
    if (prof) {
      await updateDoc(doc(db, 'users', u.uid), { publicKey: data.publicKey, publicKeyFp: data.publicKeyFp, keyBackup: backup });
      // Publish the new key in every company so teammates can share channel keys again.
      const batch = writeBatch(db);
      for (const cid of prof.companyIds) {
        batch.update(doc(db, 'companies', cid, 'members', u.uid), { publicKey: data.publicKey, publicKeyFp: data.publicKeyFp });
      }
      await batch.commit();
    } else {
      await setDoc(doc(db, 'users', u.uid), { ...data, createdAt: serverTimestamp() });
    }
    await saveIdentity(u.uid, keys);
    setIdentity(keys);
  }, []);

  const signUp = useCallback(
    async (name: string, email: string, password: string) => {
      const cred = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(cred.user, { displayName: name });
      const { keys, backup } = await createIdentity(password);
      await setDoc(doc(db, 'users', cred.user.uid), {
        displayName: name,
        email: cred.user.email ?? email,
        publicKey: keys.publicJwk,
        publicKeyFp: keys.fingerprint,
        keyBackup: backup,
        companyIds: [],
        createdAt: serverTimestamp(),
      });
      await saveIdentity(cred.user.uid, keys);
      setIdentity(keys);
      sendEmailVerification(cred.user).catch(() => undefined);
    },
    [],
  );

  const signIn = useCallback(async (email: string, password: string) => {
    pendingPassword.current = password;
    const cred = await signInWithEmailAndPassword(auth, email, password);
    // Open the key right away so the user lands straight in their chats.
    const snap = await getDoc(doc(db, 'users', cred.user.uid));
    if (snap.exists()) {
      const prof = snap.data() as UserDoc;
      const local = await loadIdentity(cred.user.uid);
      if (local && local.publicJwk === prof.publicKey) {
        setIdentity(local);
        return;
      }
      try {
        const keys = await openIdentity(prof.keyBackup, prof.publicKey, password);
        await saveIdentity(cred.user.uid, keys);
        setIdentity(keys);
      } catch {
        // Password was reset by email. The unlock screen explains the options.
      }
    }
  }, []);

  const unlock = useCallback(
    async (password: string) => {
      if (!user || !profile) return;
      const keys = await openIdentity(profile.keyBackup, profile.publicKey, password);
      await saveIdentity(user.uid, keys);
      setIdentity(keys);
    },
    [user, profile],
  );

  const replaceIdentity = useCallback(
    async (password: string) => {
      if (!user) return;
      // Prove the password is the current account password before replacing keys.
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? '', password));
      const { keys, backup } = await createIdentity(password);
      await publishKey(user, keys, profile ?? null, backup);
    },
    [user, profile, publishKey],
  );

  const changePassword = useCallback(
    async (current: string, next: string) => {
      if (!user || !profile) return;
      await reauthenticateWithCredential(user, EmailAuthProvider.credential(user.email ?? '', current));
      const backup = await resealIdentity(profile.keyBackup, current, next).catch((e) => {
        if (e instanceof WrongPasswordError) throw new KeyMismatchError();
        throw e;
      });
      await updatePassword(user, next);
      await updateDoc(doc(db, 'users', user.uid), { keyBackup: backup });
    },
    [user, profile],
  );

  const updateName = useCallback(
    async (name: string) => {
      if (!user || !profile) return;
      await updateProfile(user, { displayName: name });
      await updateDoc(doc(db, 'users', user.uid), { displayName: name });
      const batch = writeBatch(db);
      for (const cid of profile.companyIds) batch.update(doc(db, 'companies', cid, 'members', user.uid), { displayName: name });
      await batch.commit();
    },
    [user, profile],
  );

  const signOut = useCallback(async () => {
    if (user) {
      await forgetIdentity(user.uid);
      // Remove this device's push token so notifications stop here.
      const devices = await getDocs(collection(db, 'users', user.uid, 'devices')).catch(() => null);
      const mine = localStorage.getItem('hubco-device-id');
      const batch = writeBatch(db);
      devices?.docs.forEach((d) => d.id === mine && batch.delete(d.ref));
      await batch.commit().catch(() => undefined);
    }
    setIdentity(null);
    await fbSignOut(auth);
  }, [user]);

  const value = useMemo<Session>(
    () => ({
      status,
      user,
      profile: profile ?? null,
      identity,
      signUp,
      signIn,
      unlock,
      replaceIdentity,
      changePassword,
      updateName,
      signOut,
    }),
    [status, user, profile, identity, signUp, signIn, unlock, replaceIdentity, changePassword, updateName, signOut],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}
