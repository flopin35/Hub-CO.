// Attack tests: each one is something a malicious insider or outsider could try
// with a normal account and the Firebase SDK. All of them must be refused.
import { assertFails, assertSucceeds, initializeTestEnvironment } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { Timestamp, arrayUnion, deleteDoc, doc, getDoc, getDocs, collection, setDoc, updateDoc, writeBatch, serverTimestamp } from 'firebase/firestore';

let env;
const day = 86400000;
const PUB = '{"crv":"P-256","kty":"EC","x":"a","y":"b"}';
const W = { iv: 'a', ct: 'b', fromUid: 'owner', fromPub: PUB };
const H = 'a'.repeat(64);

beforeAll(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-attacks',
    firestore: { rules: readFileSync(new URL('../../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8080 },
  });
});
afterAll(() => env.cleanup());

async function seed() {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const plan = { status: 'trialing', planId: null, trialEndsAt: Timestamp.fromMillis(Date.now() + 7 * day), currentPeriodEnd: null };
    await setDoc(doc(db, 'companies/acme'), { name: 'Acme', ownerId: 'owner', plan });
    const m = (role) => ({ role, displayName: role, publicKey: PUB, publicKeyFp: `fp-${role}` });
    for (const r of ['owner', 'admin', 'manager', 'member', 'guest', 'bob']) await setDoc(doc(db, `companies/acme/members/${r}`), m(r === 'bob' ? 'member' : r));
    await setDoc(doc(db, 'companies/acme/memberEmails/member'), { email: 'member@x.co' });
    await setDoc(doc(db, 'companies/acme/channels/general'), {
      kind: 'public', name: 'general', memberIds: ['owner', 'admin', 'manager', 'member', 'bob'], createdBy: 'owner', keyVersion: 1, rekeyNeeded: false, keyCommits: { 1: H },
    });
    await setDoc(doc(db, 'companies/acme/channels/team'), {
      kind: 'private', name: 'team', memberIds: ['owner', 'member', 'bob', 'guest'], createdBy: 'owner', keyVersion: 2, rekeyNeeded: false, keyCommits: { 1: H, 2: H },
    });
    await setDoc(doc(db, 'companies/acme/channels/general/keys/bob'), { recipientFp: 'fp-member', versions: { 1: W } });
    await setDoc(doc(db, 'companies/acme/channels/general/messages/m1'), { senderId: 'bob', keyVersion: 1, iv: 'x', ct: 'y', createdAt: Timestamp.now(), reactions: { bob: ['👍'] } });
  });
}

const as = (uid) => env.authenticatedContext(uid).firestore();
const msg = (s) => ({ senderId: s, keyVersion: 1, iv: 'a', ct: 'b', createdAt: serverTimestamp() });

/** Sends a message the way the app does: the message plus the sender's rate-limit counter, in one batch. */
function send(db, uid, id, counter, ch = 'general') {
  const b = writeBatch(db);
  b.set(doc(db, `companies/acme/channels/${ch}/messages/${id}`), msg(uid));
  b.set(doc(db, `companies/acme/members/${uid}/limits/send`), counter);
  return b.commit();
}

describe('encryption keys cannot be planted', () => {
  beforeEach(() => seed());
  it('refuses a key copy for a version that does not exist yet', async () => {
    const ref = doc(as('member'), 'companies/acme/channels/general/keys/bob');
    await assertFails(setDoc(ref, { recipientFp: 'fp-member', versions: { 2: W } }, { merge: true }));
    await assertFails(setDoc(doc(as('member'), 'companies/acme/channels/general/keys/admin'), { recipientFp: 'fp-admin', versions: { 1: W, 7: W } }));
  });
  it('still lets teammates share existing versions', async () => {
    await assertSucceeds(setDoc(doc(as('member'), 'companies/acme/channels/team/keys/bob'), { recipientFp: 'fp-member', versions: { 1: W, 2: W } }));
  });
  it('rotation must publish a commitment for exactly the new version', async () => {
    await env.withSecurityRulesDisabled((c) => updateDoc(doc(c.firestore(), 'companies/acme/channels/general'), { rekeyNeeded: true }));
    const ref = doc(as('member'), 'companies/acme/channels/general');
    await assertFails(updateDoc(ref, { keyVersion: 2, rekeyNeeded: false }));
    await assertFails(updateDoc(ref, { keyVersion: 2, rekeyNeeded: false, 'keyCommits.1': 'b'.repeat(64), 'keyCommits.2': H }));
    await assertSucceeds(updateDoc(ref, { keyVersion: 2, rekeyNeeded: false, 'keyCommits.2': H }));
  });
  it('nobody can rewrite a published commitment', async () => {
    await assertFails(updateDoc(doc(as('owner'), 'companies/acme/channels/general'), { 'keyCommits.1': 'b'.repeat(64) }));
  });
  it('a member may delete their own broken key copy so teammates resend it, but not someone else’s', async () => {
    await assertFails(deleteDoc(doc(as('member'), 'companies/acme/channels/general/keys/bob')));
    await assertSucceeds(deleteDoc(doc(as('bob'), 'companies/acme/channels/general/keys/bob')));
  });
});

describe('reactions', () => {
  beforeEach(() => seed());
  it('you can only change your own reactions', async () => {
    const ref = doc(as('member'), 'companies/acme/channels/general/messages/m1');
    await assertSucceeds(updateDoc(ref, { 'reactions.member': ['🎉'] }));
    await assertFails(updateDoc(ref, { 'reactions.bob': [] }));
    await assertFails(updateDoc(ref, { reactions: {} }));
    await assertFails(updateDoc(ref, { 'reactions.member': Array(20).fill('x') }));
  });
});

describe('message flooding', () => {
  beforeEach(() => seed());
  it('a message must come with the sender’s counter', async () => {
    await assertFails(setDoc(doc(as('member'), 'companies/acme/channels/general/messages/a'), msg('member')));
    await assertSucceeds(send(as('member'), 'member', 'b', { start: serverTimestamp(), n: 1, last: serverTimestamp() }));
  });
  it('the counter cannot be reset early or skipped', async () => {
    const db = as('member');
    await assertSucceeds(send(db, 'member', 'a1', { start: serverTimestamp(), n: 1, last: serverTimestamp() }));
    const cur = (await getDoc(doc(db, 'companies/acme/members/member/limits/send'))).data();
    await assertFails(send(db, 'member', 'a2', { start: serverTimestamp(), n: 1, last: serverTimestamp() }));
    await assertFails(send(db, 'member', 'a3', { start: cur.start, n: cur.n, last: serverTimestamp() }));
    await assertSucceeds(send(db, 'member', 'a4', { start: cur.start, n: cur.n + 1, last: serverTimestamp() }));
  });
  it('stops at the per-minute limit', async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'companies/acme/members/member/limits/send'), { start: Timestamp.now(), n: 60, last: Timestamp.now() }));
    const cur = (await getDoc(doc(as('member'), 'companies/acme/members/member/limits/send'))).data();
    await assertFails(send(as('member'), 'member', 'z', { start: cur.start, n: 61, last: serverTimestamp() }));
  });
  it('nobody can touch someone else’s counter', async () => {
    await assertFails(setDoc(doc(as('member'), 'companies/acme/members/bob/limits/send'), { start: serverTimestamp(), n: 1, last: serverTimestamp() }));
  });
});

describe('junk and privacy', () => {
  beforeEach(() => seed());
  it('typing and read markers only hold what the app writes', async () => {
    await assertFails(setDoc(doc(as('member'), 'companies/acme/channels/general/typing/member'), { at: serverTimestamp(), junk: 'x'.repeat(5000) }));
    await assertSucceeds(setDoc(doc(as('member'), 'companies/acme/channels/general/typing/member'), { at: serverTimestamp() }));
    await assertFails(setDoc(doc(as('member'), 'companies/acme/members/member/reads/general'), { at: serverTimestamp(), junk: 'x' }));
    await assertSucceeds(setDoc(doc(as('member'), 'companies/acme/members/member/reads/general'), { at: serverTimestamp() }));
  });
  it('guests cannot read people’s email addresses; managers can', async () => {
    await assertFails(getDocs(collection(as('guest'), 'companies/acme/memberEmails')));
    await assertFails(getDocs(collection(as('member'), 'companies/acme/memberEmails')));
    await assertSucceeds(getDocs(collection(as('manager'), 'companies/acme/memberEmails')));
  });
  it('members cannot add outsiders to a channel', async () => {
    await assertFails(updateDoc(doc(as('member'), 'companies/acme/channels/team'), { memberIds: arrayUnion('stranger') }));
    await assertSucceeds(updateDoc(doc(as('member'), 'companies/acme/channels/team'), { memberIds: arrayUnion('manager') }));
  });
  it('new channels must commit to their first key', async () => {
    const ch = { kind: 'private', name: 'x', memberIds: ['member'], createdBy: 'member', createdAt: serverTimestamp(), keyVersion: 1, rekeyNeeded: false };
    await assertFails(setDoc(doc(as('member'), 'companies/acme/channels/n1'), ch));
    await assertSucceeds(setDoc(doc(as('member'), 'companies/acme/channels/n2'), { ...ch, keyCommits: { 1: H } }));
  });
  it('mutes are private and hold only a timestamp', async () => {
    await assertSucceeds(setDoc(doc(as('member'), 'companies/acme/members/member/mutes/general'), { at: serverTimestamp() }));
    await assertFails(setDoc(doc(as('member'), 'companies/acme/members/member/mutes/team'), { at: serverTimestamp(), x: 1 }));
    await assertFails(setDoc(doc(as('member'), 'companies/acme/members/bob/mutes/general'), { at: serverTimestamp() }));
    await assertFails(getDoc(doc(as('bob'), 'companies/acme/members/member/mutes/general')));
    await assertSucceeds(deleteDoc(doc(as('member'), 'companies/acme/members/member/mutes/general')));
  });
  it('security log is for admins and the owner, and nobody can write it', async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'companies/acme/audit/a1'), { action: 'member.joined', at: Timestamp.now() }));
    await assertSucceeds(getDoc(doc(as('admin'), 'companies/acme/audit/a1')));
    await assertSucceeds(getDoc(doc(as('owner'), 'companies/acme/audit/a1')));
    await assertFails(getDoc(doc(as('manager'), 'companies/acme/audit/a1')));
    await assertFails(getDoc(doc(as('member'), 'companies/acme/audit/a1')));
    await assertFails(setDoc(doc(as('owner'), 'companies/acme/audit/a2'), { action: 'fake' }));
    await assertFails(updateDoc(doc(as('owner'), 'companies/acme/audit/a1'), { action: 'edited' }));
  });
  it('upload reservations and usage are server-only', async () => {
    await assertFails(setDoc(doc(as('member'), 'companies/acme/uploads/abcdefghijabcdefghij'), { uid: 'member', ch: 'general', size: 999999999 }));
    await assertFails(setDoc(doc(as('owner'), 'companies/acme/usage/2026-12-18'), { bytes: 0 }));
  });
  it('signed-in devices are private, and the sign-out time cannot be changed by the client', async () => {
    await env.withSecurityRulesDisabled((c) => setDoc(doc(c.firestore(), 'users/bob'), { displayName: 'b', email: 'b@x.co', publicKey: 'k', publicKeyFp: 'f', keyBackup: { v: 1, salt: 's', iv: 'i', ct: 'c', iter: 1 }, companyIds: [], sessionsRevokedAt: Timestamp.now() }));
    await assertSucceeds(setDoc(doc(as('bob'), 'users/bob/sessions/d1'), { label: 'Chrome on Windows', lastSeen: serverTimestamp() }));
    await assertFails(setDoc(doc(as('bob'), 'users/bob/sessions/d2'), { label: 'x', lastSeen: serverTimestamp(), evil: true }));
    await assertFails(getDoc(doc(as('member'), 'users/bob/sessions/d1')));
    await assertFails(setDoc(doc(as('member'), 'users/bob/sessions/d3'), { label: 'x', lastSeen: serverTimestamp() }));
    await assertFails(updateDoc(doc(as('bob'), 'users/bob'), { sessionsRevokedAt: Timestamp.fromMillis(0) }));
    await assertSucceeds(updateDoc(doc(as('bob'), 'users/bob'), { displayName: 'Bob' }));
  });
});
