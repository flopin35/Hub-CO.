import { initializeApp } from 'firebase/app';
import { ReCaptchaEnterpriseProvider, initializeAppCheck } from 'firebase/app-check';
import { connectAuthEmulator, getAuth } from 'firebase/auth';
import {
  connectFirestoreEmulator,
  initializeFirestore,
  persistentLocalCache,
  persistentMultipleTabManager,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions';
import { connectStorageEmulator, getStorage } from 'firebase/storage';

const env = import.meta.env;
const isLocalHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname) || location.hostname.endsWith('.localhost');
export const usingEmulators = env.VITE_USE_EMULATORS === 'true' || (!env.VITE_FIREBASE_API_KEY && isLocalHost);
// False on a deployed site that has no Firebase config yet: marketing pages work, sign-in shows a notice.
export const backendReady = usingEmulators || !!env.VITE_FIREBASE_API_KEY;

const config = !env.VITE_FIREBASE_API_KEY
  ? { apiKey: 'demo-key', projectId: 'demo-hubco', authDomain: 'demo-hubco.firebaseapp.com', storageBucket: 'demo-hubco.appspot.com', appId: 'demo' }
  : {
      apiKey: env.VITE_FIREBASE_API_KEY,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
      projectId: env.VITE_FIREBASE_PROJECT_ID,
      storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
      messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
      appId: env.VITE_FIREBASE_APP_ID,
    };

export const app = initializeApp(config);

// App Check proves requests come from this site, not from a script using the
// public config. Turned on by setting VITE_RECAPTCHA_SITE_KEY (reCAPTCHA Enterprise).
if (!usingEmulators && env.VITE_RECAPTCHA_SITE_KEY) {
  initializeAppCheck(app, { provider: new ReCaptchaEnterpriseProvider(env.VITE_RECAPTCHA_SITE_KEY), isTokenAutoRefreshEnabled: true });
}
export const auth = getAuth(app);
export const db = initializeFirestore(app, {
  // Offline cache makes the app open instantly and keeps working on bad networks.
  // Only ciphertext is cached, so this does not weaken the encryption.
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});
export const storage = getStorage(app);
export const functions = getFunctions(app, env.VITE_FUNCTIONS_REGION || 'europe-west1');

if (usingEmulators) {
  const host = env.VITE_EMULATOR_HOST || location.hostname;
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
  connectStorageEmulator(storage, host, 9199);
  connectFunctionsEmulator(functions, host, 5001);
}
