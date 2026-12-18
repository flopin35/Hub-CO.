// Security rules tests. Run with the Firestore emulator:
//   firebase emulators:exec --only firestore "npx vitest run rules"
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { Timestamp, arrayUnion, deleteField, doc, getDoc, getDocs, collection, query, where, setDoc, updateDoc, writeBatch, serverTimestamp } from 'firebase/firestore';

let env;
const day = 86400000;
const PUB = '{"crv":"P-256","kty":"EC","x":"a","y":"b"}';
const H = 'a'.repeat(64);
const fresh = () => ({ start: serverTimestamp(), n: 1, last: serverTimestamp() });
function send(db, uid, id, msg) {
  const b = writeBatch(db);
  b.set(doc(db, `companies/acme/channels/general/messages/${id}`), msg);
  b.set(doc(db, `companies/acme/members/${uid}/limits/send`), fresh());
  return b.commit();
}
const backup = { v: 1, salt: 's', iv: 'i', ct: 'c', iter: 600000 };

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-rules',
    firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(() => env.cleanup());

async function seed({ planStatus = 'trialing', trialEndsInDays = 7 } = {}) {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const plan = { status: planStatus, planId: null, trialEndsAt: Timestamp.fromMillis(Date.now() + trialEndsInDays * day), currentPeriodEnd: null };
    await setDoc(doc(db, 'companies/acme'), { name: 'Acme', ownerId: 'owner', plan });
    await setDoc(doc(db, 'companies/rival'), { name: 'Rival', ownerId: 'spy', plan });
    const m = (role) => ({ role, displayName: role, email: `${role}@x.co`, publicKey: PUB, publicKeyFp: `fp-${role}` });
    for (const r of ['owner', 'admin', 'manager', 'member', 'guest']) await setDoc(doc(db, `companies/acme/members/${r}`), m(r));
    await setDoc(doc(db, 'companies/rival/members/spy'), m('owner'));
    await setDoc(doc(db, 'companies/acme/channels/general'), { kind: 'public', name: 'general', memberIds: ['owner', 'admin', 'manager', 'member'], createdBy: 'owner', keyVersion: 1, rekeyNeeded: false });
    await setDoc(doc(db, 'companies/acme/channels/secret'), { kind: 'private', name: 'secret', memberIds: ['owner', 'guest'], createdBy: 'owner', keyVersion: 1, rekeyNeeded: false });
    await setDoc(doc(db, 'companies/acme/channels/open2'), { kind: 'public', name: 'open2', memberIds: ['owner'], createdBy: 'owner', keyVersion: 1, rekeyNeeded: false });
    await setDoc(doc(db, 'companies/acme/channels/general/messages/m1'), { senderId: 'member', keyVersion: 1, iv: 'x', ct: 'y', createdAt: Timestamp.now() });
    await setDoc(doc(db, 'companies/acme/channels/general/keys/member'), { recipientFp: 'fp-member', versions: { 1: { iv: 'a', ct: 'b', fromUid: 'owner', fromPub: PUB } } });
    await setDoc(doc(db, 'users/member'), { displayName: 'm', email: 'm@x.co', publicKey: PUB, publicKeyFp: 'fp', keyBackup: backup, companyIds: ['acme'] });
  });
}

const as = (uid) => env.authenticatedContext(uid).firestore();
const anon = () => env.unauthenticatedContext().firestore();

describe('company isolation', () => {
  beforeEach(() => seed());
  it('members of another company cannot read anything', async () => {
    const db = as('spy');
    await assertFails(getDoc(doc(db, 'companies/acme')));
    await assertFails(getDocs(collection(db, 'companies/acme/members')));
    await assertFails(getDoc(doc(db, 'companies/acme/channels/general')));
    await assertFails(getDocs(collection(db, 'companies/acme/channels/general/messages')));
    await assertFails(getDocs(collection(db, 'companies/acme/channels/general/keys')));
  });
  it('signed-out visitors cannot read anything', async () => {
    await assertFails(getDoc(doc(anon(), 'companies/acme')));
    await assertFails(getDoc(doc(anon(), 'users/member')));
  });
  it('outsiders cannot write messages or join channels', async () => {
    const db = as('spy');
    await assertFails(setDoc(doc(db, 'companies/acme/channels/general/messages/x'), { senderId: 'spy', keyVersion: 1, iv: 'a', ct: 'b', createdAt: serverTimestamp() }));
    await assertFails(updateDoc(doc(db, 'companies/acme/channels/general'), { memberIds: arrayUnion('spy') }));
  });
  it('nobody can make themselves a member or change their role', async () => {
    await assertFails(setDoc(doc(as('spy'), 'companies/acme/members/spy'), { role: 'owner' }));
    await assertFails(updateDoc(doc(as('member'), 'companies/acme/members/member'), { role: 'owner' }));
  });
  it('clients cannot change the plan', async () => {
    await assertFails(updateDoc(doc(as('owner'), 'companies/acme'), { 'plan.status': 'active' }));
  });
  it('users only read their own profile and cannot add companies to it', async () => {
    await assertSucceeds(getDoc(doc(as('member'), 'users/member')));
    await assertFails(getDoc(doc(as('owner'), 'users/member')));
    await assertFails(updateDoc(doc(as('member'), 'users/member'), { companyIds: ['acme', 'rival'] }));
  });
});

describe('channels and roles', () => {
  beforeEach(() => seed());
  it('members read channels they are in; guests only see their own', async () => {
    await assertSucceeds(getDocs(collection(as('member'), 'companies/acme/channels/general/messages')));
    await assertSucceeds(getDocs(query(collection(as('member'), 'companies/acme/channels'), where('kind', '==', 'public'))));
    await assertFails(getDocs(query(collection(as('guest'), 'companies/acme/channels'), where('kind', '==', 'public'))));
    await assertSucceeds(getDocs(query(collection(as('guest'), 'companies/acme/channels'), where('memberIds', 'array-contains', 'guest'))));
    await assertFails(getDocs(collection(as('guest'), 'companies/acme/channels/general/messages')));
    await assertFails(getDocs(collection(as('member'), 'companies/acme/channels/secret/messages')));
  });
  it('members can join public channels, guests cannot', async () => {
    await assertSucceeds(updateDoc(doc(as('member'), 'companies/acme/channels/open2'), { memberIds: arrayUnion('member') }));
    await assertFails(updateDoc(doc(as('guest'), 'companies/acme/channels/open2'), { memberIds: arrayUnion('guest') }));
    await assertFails(updateDoc(doc(as('member'), 'companies/acme/channels/secret'), { memberIds: arrayUnion('member') }));
  });
  it('only managers and up create public channels; members create private ones', async () => {
    const ch = (kind, by) => ({ kind, name: 'x', memberIds: [by], createdBy: by, createdAt: serverTimestamp(), keyVersion: 1, rekeyNeeded: false, keyCommits: { 1: H } });
    await assertFails(setDoc(doc(as('member'), 'companies/acme/channels/p1'), ch('public', 'member')));
    await assertSucceeds(setDoc(doc(as('manager'), 'companies/acme/channels/p2'), ch('public', 'manager')));
    await assertSucceeds(setDoc(doc(as('member'), 'companies/acme/channels/p3'), ch('private', 'member')));
    await assertFails(setDoc(doc(as('guest'), 'companies/acme/channels/p4'), ch('private', 'guest')));
  });
  it('direct messages need the right id and two company members', async () => {
    const dm = (a, b) => ({ kind: 'dm', name: 'dm', memberIds: [a, b].sort(), createdBy: 'member', createdAt: serverTimestamp(), keyVersion: 1, rekeyNeeded: false, keyCommits: { 1: H } });
    await assertSucceeds(setDoc(doc(as('member'), 'companies/acme/channels/dm_guest_member'), dm('member', 'guest')));
    await assertFails(setDoc(doc(as('member'), 'companies/acme/channels/dm_member_spy'), dm('member', 'spy')));
    await assertFails(setDoc(doc(as('member'), 'companies/acme/channels/dm_x'), dm('member', 'owner')));
  });
  it('messages must be sent as yourself', async () => {
    const msg = (s) => ({ senderId: s, keyVersion: 1, iv: 'a', ct: 'b', createdAt: serverTimestamp() });
    await assertSucceeds(send(as('member'), 'member', 'a', msg('member')));
    await assertFails(send(as('member'), 'member', 'b', msg('owner')));
    await assertFails(setDoc(doc(as('member'), 'companies/acme/channels/general/messages/c'), msg('member')));
  });
  it('only the sender edits; sender or admins delete; anyone reacts', async () => {
    const ref = (u) => doc(as(u), 'companies/acme/channels/general/messages/m1');
    await assertFails(updateDoc(ref('manager'), { ct: 'z', iv: 'q', keyVersion: 1, editedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref('member'), { ct: 'z', iv: 'q', keyVersion: 1, editedAt: serverTimestamp() }));
    await assertSucceeds(updateDoc(ref('manager'), { 'reactions.manager': ['👍'] }));
    await assertFails(updateDoc(ref('manager'), { deleted: true, ct: '', iv: '', editedAt: serverTimestamp(), reactions: deleteField() }));
    await assertSucceeds(updateDoc(ref('admin'), { deleted: true, ct: '', iv: '', editedAt: serverTimestamp(), reactions: deleteField() }));
  });
  it('key copies cannot be overwritten while the recipient key is unchanged', async () => {
    const ref = doc(as('owner'), 'companies/acme/channels/general/keys/member');
    await assertFails(setDoc(ref, { recipientFp: 'fp-member', versions: { 1: { iv: 'EVIL', ct: 'EVIL', fromUid: 'owner', fromPub: PUB } } }));
    await assertFails(setDoc(ref, { recipientFp: 'fp-member', versions: { 2: { iv: 'a', ct: 'b', fromUid: 'owner', fromPub: PUB } } }, { merge: true }));
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'companies/acme/channels/general'), { keyVersion: 2, 'keyCommits.2': H }));
    await assertSucceeds(setDoc(ref, { recipientFp: 'fp-member', versions: { 2: { iv: 'a', ct: 'b', fromUid: 'owner', fromPub: PUB } } }, { merge: true }));
    await assertFails(setDoc(ref, { recipientFp: 'wrong-fp', versions: {} }));
  });
  it('key rotation only when needed, one version at a time', async () => {
    await assertFails(updateDoc(doc(as('member'), 'companies/acme/channels/general'), { keyVersion: 2, rekeyNeeded: false, 'keyCommits.2': H }));
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'companies/acme/channels/general'), { rekeyNeeded: true }));
    await assertFails(updateDoc(doc(as('member'), 'companies/acme/channels/general'), { keyVersion: 5, rekeyNeeded: false, 'keyCommits.5': H }));
    await assertFails(updateDoc(doc(as('member'), 'companies/acme/channels/general'), { keyVersion: 2, rekeyNeeded: false }));
    await assertSucceeds(updateDoc(doc(as('member'), 'companies/acme/channels/general'), { keyVersion: 2, rekeyNeeded: false, 'keyCommits.2': H }));
  });
});

describe('plan enforcement', () => {
  it('an expired trial makes the company read-only', async () => {
    await seed({ trialEndsInDays: -1 });
    await assertSucceeds(getDocs(collection(as('member'), 'companies/acme/channels/general/messages')));
    await assertFails(send(as('member'), 'member', 'late', { senderId: 'member', keyVersion: 1, iv: 'a', ct: 'b', createdAt: serverTimestamp() }));
  });
});
