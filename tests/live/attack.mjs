// Live attack test. Creates two throwaway accounts and companies, tries the
// attacks a real outsider or insider would try, then deletes everything it made.
//
//   Live:      FIREBASE_API_KEY=... FIREBASE_PROJECT=funproject-7f774 node tests/live/attack.mjs
//   Emulator:  HUBCO_EMULATOR=1 node tests/live/attack.mjs
//
// Prints one line per check and a list of server-only leftovers (trial claims)
// to delete with the Firebase CLI.
import { initializeApp, deleteApp } from 'firebase/app';
import { connectAuthEmulator, createUserWithEmailAndPassword, getAuth } from 'firebase/auth';
import {
  collection,
  connectFirestoreEmulator,
  doc,
  getDoc,
  getDocs,
  getFirestore,
  setLogLevel,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { connectFunctionsEmulator, getFunctions, httpsCallable } from 'firebase/functions';
import { connectStorageEmulator, getStorage, ref, uploadBytes } from 'firebase/storage';
import { createHash, webcrypto } from 'node:crypto';

setLogLevel('silent');
const EMU = process.env.HUBCO_EMULATOR === '1';
const PROJECT = EMU ? 'demo-hubco' : process.env.FIREBASE_PROJECT;
const API_KEY = EMU ? 'demo-key' : process.env.FIREBASE_API_KEY;
const REGION = 'europe-west1';
if (!PROJECT || !API_KEY) throw new Error('Set FIREBASE_PROJECT and FIREBASE_API_KEY, or HUBCO_EMULATOR=1');
const WEBHOOK = EMU
  ? `http://127.0.0.1:5001/${PROJECT}/${REGION}/paystackWebhook`
  : `https://${REGION}-${PROJECT}.cloudfunctions.net/paystackWebhook`;

const stamp = Date.now().toString(36);
const results = [];
const made = { users: [], companies: [], emails: [] };
const sha = (s) => createHash('sha256').update(s).digest('hex');

function record(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
}

/** Expects the promise to be refused. */
async function blocked(name, p, codes = ['permission-denied']) {
  try {
    await p;
    record(name, false, 'the attack worked');
  } catch (e) {
    const code = String(e?.code ?? '').replace(/^(functions|firestore|storage)\//, '');
    const ok = codes.some((c) => code.includes(c) || String(e?.message).toLowerCase().includes(c));
    record(name, ok, code || e?.message);
  }
}

async function person(name) {
  const app = initializeApp({ apiKey: API_KEY, projectId: PROJECT, authDomain: `${PROJECT}.firebaseapp.com`, storageBucket: EMU ? `${PROJECT}.appspot.com` : `${PROJECT}.firebasestorage.app` }, `${name}-${stamp}`);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const fns = getFunctions(app, REGION);
  const storage = getStorage(app);
  if (EMU) {
    connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
    connectFirestoreEmulator(db, '127.0.0.1', 8080);
    connectFunctionsEmulator(fns, '127.0.0.1', 5001);
    connectStorageEmulator(storage, '127.0.0.1', 9199);
  }
  const email = `hubco-sec-${stamp}-${name}@example.com`;
  const cred = await createUserWithEmailAndPassword(auth, email, `Sec-${stamp}-Pw!9`);
  const uid = cred.user.uid;
  made.users.push({ name, uid, email });
  made.emails.push(email);
  const pair = await webcrypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveKey']);
  const jwk = await webcrypto.subtle.exportKey('jwk', pair.publicKey);
  const publicKey = JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
  await setDoc(doc(db, 'users', uid), {
    displayName: `Security test ${name}`,
    email,
    publicKey,
    publicKeyFp: sha(publicKey).slice(0, 40),
    keyBackup: { v: 1, salt: 's', iv: 'i', ct: 'c', iter: 600000 },
    companyIds: [],
    createdAt: serverTimestamp(),
  });
  const call = (fn, data) => httpsCallable(fns, fn)(data).then((r) => r.data);
  return { name, app, auth, db, storage, uid, email, call };
}

async function main() {
  const V = await person('victim');
  const A = await person('attacker');
  const { companyId: vc } = await V.call('createCompany', { name: `Security test victim ${stamp}` });
  made.companies.push(vc);
  const { companyId: ac } = await A.call('createCompany', { name: `Security test attacker ${stamp}` });
  made.companies.push(ac);
  console.log(`made companies ${vc} (victim) and ${ac} (attacker)\n`);

  // --- outsider attacks on another company
  await blocked('outsider cannot read the company', getDoc(doc(A.db, 'companies', vc)));
  await blocked('outsider cannot list members', getDocs(collection(A.db, 'companies', vc, 'members')));
  await blocked('outsider cannot list channels', getDocs(collection(A.db, 'companies', vc, 'channels')));
  await blocked('outsider cannot read messages', getDocs(collection(A.db, 'companies', vc, 'channels', 'general', 'messages')));
  await blocked('outsider cannot read member emails', getDocs(collection(A.db, 'companies', vc, 'memberEmails')));
  await blocked('outsider cannot make themselves a member', setDoc(doc(A.db, 'companies', vc, 'members', A.uid), { role: 'owner', displayName: 'x' }));
  await blocked('outsider cannot add the company to their profile', updateDoc(doc(A.db, 'users', A.uid), { companyIds: [ac, vc] }));
  await blocked('outsider cannot join a channel', updateDoc(doc(A.db, 'companies', vc, 'channels', 'general'), { memberIds: [V.uid, A.uid] }));
  {
    const b = writeBatch(A.db);
    b.set(doc(A.db, 'companies', vc, 'channels', 'general', 'messages', `x${stamp}`), { senderId: A.uid, keyVersion: 1, iv: 'a', ct: 'b', createdAt: serverTimestamp() });
    b.set(doc(A.db, 'companies', vc, 'members', A.uid, 'limits', 'send'), { start: serverTimestamp(), n: 1, last: serverTimestamp() });
    await blocked('outsider cannot post a message', b.commit());
  }
  await blocked('outsider cannot read another person\'s profile', getDoc(doc(A.db, 'users', V.uid)));
  await blocked('outsider cannot upload files into the company', uploadBytes(ref(A.storage, `companies/${vc}/channels/general/x${stamp}`), new Uint8Array([1, 2, 3]), { contentType: 'application/octet-stream' }), ['unauthorized', 'permission']);
  await blocked('outsider cannot invite people', A.call('createInvite', { companyId: vc, role: 'admin' }));
  await blocked('outsider cannot change roles', A.call('changeRole', { companyId: vc, uid: A.uid, role: 'owner' }));
  await blocked('outsider cannot remove members', A.call('removeMember', { companyId: vc, uid: V.uid }));
  await blocked('outsider cannot delete the company', A.call('deleteCompany', { companyId: vc }));
  await blocked('outsider cannot start a checkout', A.call('startCheckout', { companyId: vc, planId: 'monthly' }));

  // --- insider tricks in their own company
  await blocked('cannot give yourself a paid plan', updateDoc(doc(A.db, 'companies', ac), { 'plan.status': 'active' }));
  await blocked('cannot hand ownership to yourself', A.call('changeRole', { companyId: ac, uid: A.uid, role: 'owner' }), ['invalid-argument']);
  await blocked('a made-up payment reference is refused', A.call('verifyCheckout', { reference: `fake_${stamp}` }), ['permission-denied', 'not-found', 'invalid', 'failed', 'internal']);
  await blocked('cannot plant a future channel key', setDoc(doc(A.db, 'companies', ac, 'channels', 'general', 'keys', A.uid), { recipientFp: 'x', versions: { 9: { iv: 'a', ct: 'b', fromUid: A.uid, fromPub: 'p' } } }));

  // Flooding: 60 messages a minute, then refused.
  let sent = 0;
  let counter = null;
  for (let i = 0; i < 61; i++) {
    const b = writeBatch(A.db);
    b.set(doc(A.db, 'companies', ac, 'channels', 'general', 'messages', `f${stamp}${i}`), { senderId: A.uid, keyVersion: 0, iv: 'a', ct: 'b', createdAt: serverTimestamp() });
    const lim = doc(A.db, 'companies', ac, 'members', A.uid, 'limits', 'send');
    b.set(lim, counter ? { start: counter.start, n: counter.n + 1, last: serverTimestamp() } : { start: serverTimestamp(), n: 1, last: serverTimestamp() });
    try {
      await b.commit();
      sent++;
      counter = (await getDoc(lim)).data();
    } catch {
      break;
    }
  }
  record('message flooding stops at 60 a minute', sent === 60, `${sent} accepted`);

  // Email-locked invite cannot be taken by someone who only typed the address.
  const inv = await V.call('createInvite', { companyId: vc, role: 'member', email: A.email });
  await blocked('unconfirmed email cannot accept a locked invite', A.call('acceptInvite', { code: inv.code }), ['failed-precondition']);
  await V.call('revokeInvite', { companyId: vc, inviteId: inv.inviteId }).catch(() => undefined);

  // A second company does not get a second free trial.
  const second = await A.call('createCompany', { name: `Security test second ${stamp}` });
  made.companies.push(second.companyId);
  record('only one free trial per person', second.trial === false, `trial=${second.trial}`);

  // Forged Paystack webhook.
  const res = await fetch(WEBHOOK, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-paystack-signature': 'f'.repeat(128) },
    body: JSON.stringify({ event: 'charge.success', data: { reference: `forged_${stamp}`, amount: 100, currency: 'GHS', status: 'success', metadata: { companyId: ac, planId: 'annual' } } }),
  }).catch((e) => ({ status: `network error ${e.message}` }));
  record('forged payment webhook is refused', res.status === 401, `HTTP ${res.status}`);
  const plan = (await getDoc(doc(A.db, 'companies', ac))).get('plan.status');
  record('attacker company is still on its trial', plan === 'trialing', plan);

  // --- clean up everything this run made
  console.log('\ncleaning up');
  await A.call('deleteCompany', { companyId: second.companyId });
  for (const p of [A, V]) {
    await p.call('deleteAccount', {}).then(
      () => console.log(`deleted ${p.name} account and company`),
      (e) => console.log(`could not delete ${p.name}: ${e.code} ${e.message}`),
    );
    await deleteApp(p.app);
  }
  console.log('\nServer-only trial claims left behind (delete with the Firebase CLI):');
  for (const u of made.users) console.log(`trialClaims/u_${u.uid}\ntrialClaims/e_${sha(u.email.toLowerCase())}`);

  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length} of ${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
}

main().catch(async (e) => {
  console.error('run stopped:', e);
  console.error('made so far:', JSON.stringify(made));
  process.exit(2);
});
