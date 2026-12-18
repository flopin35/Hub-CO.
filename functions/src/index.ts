import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, Timestamp, getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';
import { getStorage } from 'firebase-admin/storage';
import { setGlobalOptions } from 'firebase-functions/v2';
import { onDocumentCreated, onDocumentWritten } from 'firebase-functions/v2/firestore';
import { HttpsError, onCall, onRequest, type CallableRequest } from 'firebase-functions/v2/https';
import { onSchedule } from 'firebase-functions/v2/scheduler';
import { defineSecret, defineString } from 'firebase-functions/params';
import * as crypto from 'node:crypto';
import { assignableRoles, can, isRole, outranks, type Role } from '../../shared/roles';
import { DEFAULT_VAT_RATE, PLANS, TRIAL_DAYS, hasAccess, planById, priceBreakdown, toLocalMinor, type Plan, type PlanId } from '../../shared/billing';

initializeApp();
// ENFORCE_APP_CHECK=true makes every callable refuse requests that do not come
// from the real Hub CO site (see README, App Check). Leave false until the site
// sends App Check tokens, or everyone is locked out.
setGlobalOptions({ region: 'europe-west1', maxInstances: 20, enforceAppCheck: process.env.ENFORCE_APP_CHECK === 'true' });

const db = getFirestore();
const PAYSTACK_SECRET = defineSecret('PAYSTACK_SECRET_KEY');
const APP_URL = defineString('APP_URL', { default: 'http://localhost:5173' });
const VAT_RATE = defineString('VAT_RATE', { default: String(DEFAULT_VAT_RATE) });
const CURRENCY = defineString('BILLING_CURRENCY', { default: 'GHS' });
// Fixed USD to local currency rate, e.g. "12.5". Leave empty to use the day's market rate.
const FX_RATE = defineString('USD_EXCHANGE_RATE', { default: '' });

const DAY = 86_400_000;

// ---------- helpers ----------

function requireAuth(req: CallableRequest): string {
  if (!req.auth) throw new HttpsError('unauthenticated', 'Please sign in again.');
  return req.auth.uid;
}

function str(v: unknown, field: string, max = 200): string {
  if (typeof v !== 'string' || !v.trim()) throw new HttpsError('invalid-argument', `Missing ${field}.`);
  const s = v.trim();
  if (s.length > max) throw new HttpsError('invalid-argument', `${field} is too long.`);
  return s;
}

async function memberRole(cid: string, uid: string): Promise<Role | null> {
  const snap = await db.doc(`companies/${cid}/members/${uid}`).get();
  const r = snap.get('role');
  return isRole(r) ? r : null;
}

async function requireRole(cid: string, uid: string): Promise<Role> {
  const role = await memberRole(cid, uid);
  if (!role) throw new HttpsError('permission-denied', 'You are not a member of this company.');
  return role;
}

/**
 * Security log: who did what, readable by admins and the owner. Names are
 * copied in so entries still read well after someone leaves.
 */
async function audit(cid: string, actor: string | null, action: string, details: Record<string, unknown> = {}) {
  try {
    const names: Record<string, string> = {};
    const ids = [actor, typeof details.target === 'string' ? details.target : null].filter(Boolean) as string[];
    if (ids.length) {
      const snaps = await db.getAll(...ids.map((u) => db.doc(`companies/${cid}/members/${u}`)));
      snaps.forEach((d, i) => (names[ids[i]] = d.get('displayName') ?? ''));
    }
    await db.collection(`companies/${cid}/audit`).add({
      at: FieldValue.serverTimestamp(),
      action,
      actor,
      actorName: actor ? (names[actor] ?? '') : 'Hub CO',
      ...details,
      ...(typeof details.target === 'string' ? { targetName: details.targetName ?? names[details.target] ?? '' } : {}),
    });
  } catch (e) {
    console.error('audit failed', cid, action, e);
  }
}

function sha256(s: string) {
  return crypto.createHash('sha256').update(s).digest('hex');
}

// ---------- companies ----------

export const createCompany = onCall(async (req) => {
  const uid = requireAuth(req);
  const name = str(req.data?.name, 'company name', 80);
  const user = await db.doc(`users/${uid}`).get();
  if (!user.exists || !user.get('publicKey')) throw new HttpsError('failed-precondition', 'Finish setting up your account first.');
  if ((user.get('companyIds') ?? []).length >= 10) throw new HttpsError('resource-exhausted', 'You can belong to at most 10 companies.');

  const authUser = await getAuth().getUser(uid);
  const email = (authUser.email ?? '').toLowerCase();
  // One free trial per person: by account and by email address, so deleting the
  // account or making more companies does not reset it.
  const claims = [db.doc(`trialClaims/u_${uid}`), ...(email ? [db.doc(`trialClaims/e_${sha256(email)}`)] : [])];
  const claimed = (await db.getAll(...claims)).some((c) => c.exists);

  const company = db.collection('companies').doc();
  const general = company.collection('channels').doc('general');
  const now = Date.now();
  const batch = db.batch();
  for (const c of claims) batch.set(c, { at: FieldValue.serverTimestamp() }, { merge: true });
  batch.set(company, {
    name,
    ownerId: uid,
    createdAt: FieldValue.serverTimestamp(),
    plan: {
      status: claimed ? 'expired' : 'trialing',
      planId: null,
      trialEndsAt: Timestamp.fromMillis(claimed ? now : now + TRIAL_DAYS * DAY),
      currentPeriodEnd: null,
      cancelAtPeriodEnd: false,
    },
  });
  batch.set(company.collection('memberEmails').doc(uid), { email });
  batch.set(company.collection('members').doc(uid), {
    role: 'owner',
    displayName: user.get('displayName') ?? '',
    publicKey: user.get('publicKey'),
    publicKeyFp: user.get('publicKeyFp'),
    joinedAt: FieldValue.serverTimestamp(),
    lastActive: FieldValue.serverTimestamp(),
  });
  batch.set(general, {
    kind: 'public',
    name: 'general',
    topic: 'Company-wide news and conversation',
    memberIds: [uid],
    autoJoin: true,
    createdBy: uid,
    createdAt: FieldValue.serverTimestamp(),
    keyVersion: 0,
    rekeyNeeded: true,
  });
  batch.update(user.ref, { companyIds: FieldValue.arrayUnion(company.id) });
  await batch.commit();
  await audit(company.id, uid, 'company.created', { name });
  return { companyId: company.id, trial: !claimed };
});

export const renameCompany = onCall(async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  const name = str(req.data?.name, 'company name', 80);
  if (!can(await requireRole(cid, uid), 'company.edit')) throw new HttpsError('permission-denied', 'Only admins can rename the company.');
  const before = (await db.doc(`companies/${cid}`).get()).get('name');
  await db.doc(`companies/${cid}`).update({ name });
  await audit(cid, uid, 'company.renamed', { from: before ?? '', to: name });
  return { ok: true };
});

// ---------- invites ----------

export const createInvite = onCall(async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  const role = req.data?.role;
  const email = typeof req.data?.email === 'string' ? req.data.email.trim().toLowerCase().slice(0, 200) : '';
  if (!isRole(role) || role === 'owner') throw new HttpsError('invalid-argument', 'Pick a role for the invite.');
  const myRole = await requireRole(cid, uid);
  if (!can(myRole, 'members.invite') || !assignableRoles(myRole).includes(role)) {
    throw new HttpsError('permission-denied', 'Your role cannot invite people with that role.');
  }
  const token = crypto.randomBytes(24).toString('base64url');
  const ref = db.collection(`companies/${cid}/invites`).doc();
  await ref.set({
    role,
    email: email || null,
    tokenHash: sha256(token),
    createdBy: uid,
    createdAt: FieldValue.serverTimestamp(),
    expiresAt: Timestamp.fromMillis(Date.now() + 7 * DAY),
    uses: 0,
    maxUses: email ? 1 : 50,
    revoked: false,
  });
  await audit(cid, uid, 'invite.created', { role, email: email || null });
  return { inviteId: ref.id, code: `${cid}.${ref.id}.${token}` };
});

export const revokeInvite = onCall(async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  const inviteId = str(req.data?.inviteId, 'invite');
  if (!can(await requireRole(cid, uid), 'members.invite')) throw new HttpsError('permission-denied', 'You cannot manage invites.');
  const inv = await db.doc(`companies/${cid}/invites/${inviteId}`).get();
  if (!inv.exists) return { ok: true };
  await inv.ref.update({ revoked: true });
  await audit(cid, uid, 'invite.revoked', { role: inv.get('role'), email: inv.get('email') ?? null });
  return { ok: true };
});

function parseCode(code: unknown) {
  const parts = str(code, 'invite code', 300).split('.');
  if (parts.length !== 3) throw new HttpsError('invalid-argument', 'This invite link is not valid.');
  return { cid: parts[0], inviteId: parts[1], token: parts[2] };
}

async function loadInvite(code: unknown) {
  const { cid, inviteId, token } = parseCode(code);
  const ref = db.doc(`companies/${cid}/invites/${inviteId}`);
  const snap = await ref.get();
  if (!snap.exists || snap.get('tokenHash') !== sha256(token)) throw new HttpsError('not-found', 'This invite link is not valid.');
  if (snap.get('revoked')) throw new HttpsError('failed-precondition', 'This invite was cancelled. Ask for a new one.');
  if ((snap.get('expiresAt') as Timestamp).toMillis() < Date.now()) throw new HttpsError('failed-precondition', 'This invite has expired. Ask for a new one.');
  if (snap.get('uses') >= snap.get('maxUses')) throw new HttpsError('failed-precondition', 'This invite has already been used.');
  return { cid, ref, snap };
}

/** Lets the invite screen show the company name before the person accepts. */
export const previewInvite = onCall(async (req) => {
  const { cid, snap } = await loadInvite(req.data?.code);
  const company = await db.doc(`companies/${cid}`).get();
  const inviter = await db.doc(`companies/${cid}/members/${snap.get('createdBy')}`).get();
  return { companyName: company.get('name'), role: snap.get('role'), invitedBy: inviter.get('displayName') ?? null, email: snap.get('email') };
});

export const acceptInvite = onCall(async (req) => {
  const uid = requireAuth(req);
  const { cid, ref } = await loadInvite(req.data?.code);
  const userRef = db.doc(`users/${uid}`);
  const memberRef = db.doc(`companies/${cid}/members/${uid}`);
  const autoJoin = await db.collection(`companies/${cid}/channels`).where('autoJoin', '==', true).get();

  let joined: { role: Role; by: string } | null = null;
  await db.runTransaction(async (tx) => {
    joined = null;
    const [invite, user, existing] = await Promise.all([tx.get(ref), tx.get(userRef), tx.get(memberRef)]);
    if (existing.exists) return; // already a member, nothing to do
    if (!user.exists || !user.get('publicKey')) throw new HttpsError('failed-precondition', 'Finish setting up your account first.');
    const email = invite.get('email');
    const authUser = await getAuth().getUser(uid);
    if (email && authUser.email?.toLowerCase() !== email) {
      throw new HttpsError('permission-denied', `This invite is for ${email}. Sign in with that address to accept it.`);
    }
    // Anyone can sign up with someone else's address, so an invite locked to an
    // email only works once that address is confirmed.
    if (email && !authUser.emailVerified) {
      throw new HttpsError('failed-precondition', `Confirm your email address first. We sent a link to ${email}.`);
    }
    if (invite.get('uses') >= invite.get('maxUses')) throw new HttpsError('failed-precondition', 'This invite has already been used.');
    const role = invite.get('role') as Role;
    tx.set(db.doc(`companies/${cid}/memberEmails/${uid}`), { email: (authUser.email ?? '').toLowerCase() });
    tx.set(memberRef, {
      role,
      displayName: user.get('displayName') ?? '',
      publicKey: user.get('publicKey'),
      publicKeyFp: user.get('publicKeyFp'),
      joinedAt: FieldValue.serverTimestamp(),
      lastActive: FieldValue.serverTimestamp(),
      invitedBy: invite.get('createdBy'),
    });
    tx.update(ref, { uses: FieldValue.increment(1) });
    tx.update(userRef, { companyIds: FieldValue.arrayUnion(cid) });
    if (role !== 'guest') {
      for (const ch of autoJoin.docs) tx.update(ch.ref, { memberIds: FieldValue.arrayUnion(uid) });
    }
    joined = { role, by: invite.get('createdBy') };
  });
  const j = joined as { role: Role; by: string } | null;
  if (j) await audit(cid, uid, 'member.joined', { role: j.role, invitedBy: j.by });
  return { companyId: cid };
});

// ---------- members ----------

export const changeRole = onCall(async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  const target = str(req.data?.uid, 'member');
  const role = req.data?.role;
  if (!isRole(role)) throw new HttpsError('invalid-argument', 'Unknown role.');
  const [mine, theirs] = await Promise.all([requireRole(cid, uid), memberRole(cid, target)]);
  if (!theirs) throw new HttpsError('not-found', 'That person is no longer a member.');

  if (role === 'owner') {
    // Ownership transfer.
    if (mine !== 'owner') throw new HttpsError('permission-denied', 'Only the owner can hand over ownership.');
    if (target === uid) throw new HttpsError('invalid-argument', 'You already own this company.');
    if (theirs === 'guest') throw new HttpsError('failed-precondition', 'Make this person a member first, then hand over ownership.');
    const batch = db.batch();
    batch.update(db.doc(`companies/${cid}/members/${target}`), { role: 'owner' });
    // Billing stays with the company; the new owner manages it from now on.
    batch.update(db.doc(`companies/${cid}/members/${uid}`), { role: 'admin' });
    batch.update(db.doc(`companies/${cid}`), { ownerId: target });
    await batch.commit();
    await audit(cid, uid, 'owner.transferred', { target });
    return { ok: true };
  }
  if (!can(mine, 'members.changeRole') || !outranks(mine, theirs) || !assignableRoles(mine).includes(role)) {
    throw new HttpsError('permission-denied', 'Your role cannot make that change.');
  }
  await db.doc(`companies/${cid}/members/${target}`).update({ role });
  await audit(cid, uid, 'role.changed', { target, from: theirs, to: role });
  if (role === 'guest') {
    // Guests only keep the private channels they were added to.
    const pub = await db.collection(`companies/${cid}/channels`).where('kind', '==', 'public').where('memberIds', 'array-contains', target).get();
    const batch = db.batch();
    pub.docs.forEach((d) => batch.update(d.ref, { memberIds: FieldValue.arrayRemove(target), rekeyNeeded: true }));
    await batch.commit();
  }
  return { ok: true };
});

async function removeFromCompany(cid: string, target: string) {
  const channels = await db.collection(`companies/${cid}/channels`).where('memberIds', 'array-contains', target).get();
  const writer = db.bulkWriter();
  for (const ch of channels.docs) {
    if (ch.get('kind') === 'dm') {
      writer.update(ch.ref, { archived: true });
    } else {
      // Members still in the channel will rotate the key, so the removed person
      // cannot read anything written after they left.
      writer.update(ch.ref, { memberIds: FieldValue.arrayRemove(target), rekeyNeeded: true });
    }
    writer.delete(ch.ref.collection('keys').doc(target));
  }
  writer.delete(db.doc(`companies/${cid}/members/${target}`));
  writer.delete(db.doc(`companies/${cid}/memberEmails/${target}`));
  writer.delete(db.doc(`companies/${cid}/members/${target}/limits/send`));
  writer.update(db.doc(`users/${target}`), { companyIds: FieldValue.arrayRemove(cid) });
  await writer.close();
  const reads = await db.collection(`companies/${cid}/members/${target}/reads`).listDocuments();
  await Promise.all(reads.map((r) => r.delete()));
}

export const removeMember = onCall(async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  const target = str(req.data?.uid, 'member');
  const mine = await requireRole(cid, uid);
  const theirs = await memberRole(cid, target);
  if (!theirs) return { ok: true };
  if (target === uid) {
    if (mine === 'owner') throw new HttpsError('failed-precondition', 'Hand over ownership before you leave.');
  } else if (!can(mine, 'members.remove') || !outranks(mine, theirs)) {
    throw new HttpsError('permission-denied', 'Your role cannot remove this person.');
  }
  const targetName = (await db.doc(`companies/${cid}/members/${target}`).get()).get('displayName') ?? '';
  await removeFromCompany(cid, target);
  await audit(cid, uid, target === uid ? 'member.left' : 'member.removed', { target, targetName, role: theirs });
  return { ok: true };
});

// ---------- channels ----------

export const removeFromChannel = onCall(async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  const chId = str(req.data?.channelId, 'channel');
  const target = str(req.data?.uid, 'member');
  const mine = await requireRole(cid, uid);
  const ref = db.doc(`companies/${cid}/channels/${chId}`);
  const ch = await ref.get();
  if (!ch.exists || ch.get('kind') === 'dm') throw new HttpsError('not-found', 'Channel not found.');
  const isCreator = ch.get('createdBy') === uid;
  if (target !== uid && !isCreator && !can(mine, 'channels.manageAny')) {
    throw new HttpsError('permission-denied', 'Only the channel creator or an admin can remove people.');
  }
  await ref.update({ memberIds: FieldValue.arrayRemove(target), rekeyNeeded: ch.get('kind') === 'private' });
  await ref.collection('keys').doc(target).delete();
  return { ok: true };
});

export const deleteChannel = onCall(async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  const chId = str(req.data?.channelId, 'channel');
  if (chId === 'general') throw new HttpsError('failed-precondition', 'The general channel cannot be deleted.');
  const mine = await requireRole(cid, uid);
  const ref = db.doc(`companies/${cid}/channels/${chId}`);
  const ch = await ref.get();
  if (!ch.exists) return { ok: true };
  if (ch.get('createdBy') !== uid && !can(mine, 'channels.manageAny')) throw new HttpsError('permission-denied', 'Only the creator or an admin can delete this channel.');
  await db.recursiveDelete(ref);
  await audit(cid, uid, 'channel.deleted', { name: ch.get('kind') === 'dm' ? 'direct message' : ch.get('name') });
  await getStorage().bucket().deleteFiles({ prefix: `companies/${cid}/channels/${chId}/` }).catch(() => undefined);
  return { ok: true };
});

// ---------- file uploads ----------

const MAX_UPLOAD = 25 * 1024 * 1024 + 1024; // 25 MB file plus encryption overhead
const DAILY_PER_PERSON = 1024 * 1024 * 1024; // 1 GB a day
const DAILY_PER_COMPANY = 5 * 1024 * 1024 * 1024; // 5 GB a day

/**
 * Every upload is reserved here first. Storage rules only accept a file that
 * matches a reservation, so uploads need an active plan, channel membership,
 * and stay within daily limits that protect against runaway storage bills.
 */
export const reserveUpload = onCall(async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  const chId = str(req.data?.channelId, 'channel');
  const fileId = str(req.data?.fileId, 'file');
  const size = Number(req.data?.size);
  if (!/^[A-Za-z0-9]{20}$/.test(fileId)) throw new HttpsError('invalid-argument', 'Bad file id.');
  if (!Number.isInteger(size) || size <= 0 || size > MAX_UPLOAD) throw new HttpsError('invalid-argument', 'Files can be up to 25 MB.');
  await requireRole(cid, uid);
  const [company, ch] = await Promise.all([db.doc(`companies/${cid}`).get(), db.doc(`companies/${cid}/channels/${chId}`).get()]);
  if (!ch.exists || !(ch.get('memberIds') ?? []).includes(uid)) throw new HttpsError('permission-denied', 'You are not in this conversation.');
  const p = company.get('plan') ?? {};
  const plan = { ...p, trialEndsAt: p.trialEndsAt?.toMillis?.() ?? 0, currentPeriodEnd: p.currentPeriodEnd?.toMillis?.() ?? null };
  if (!hasAccess(plan)) throw new HttpsError('failed-precondition', 'This company’s plan has ended, so files cannot be sent.');

  const day = new Date().toISOString().slice(0, 10);
  const usage = db.doc(`companies/${cid}/usage/${day}`);
  const reservation = db.doc(`companies/${cid}/uploads/${fileId}`);
  await db.runTransaction(async (tx) => {
    const [u, existing] = await Promise.all([tx.get(usage), tx.get(reservation)]);
    if (existing.exists) throw new HttpsError('already-exists', 'This file was already sent.');
    const mine = (u.get(`byUser.${uid}`) ?? 0) + size;
    const total = (u.get('bytes') ?? 0) + size;
    if (mine > DAILY_PER_PERSON) throw new HttpsError('resource-exhausted', 'You have sent 1 GB of files today. Try again tomorrow.');
    if (total > DAILY_PER_COMPANY) throw new HttpsError('resource-exhausted', 'Your company has sent 5 GB of files today. Try again tomorrow.');
    tx.set(usage, { bytes: total, files: (u.get('files') ?? 0) + 1, byUser: { [uid]: mine } }, { merge: true });
    tx.set(reservation, { uid, ch: chId, size, at: FieldValue.serverTimestamp() });
  });
  return { ok: true };
});

// ---------- accounts ----------

export const deleteCompany = onCall({ secrets: [PAYSTACK_SECRET] }, async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  if ((await requireRole(cid, uid)) !== 'owner') throw new HttpsError('permission-denied', 'Only the owner can delete the company.');
  await purgeCompany(cid);
  return { ok: true };
});

async function purgeCompany(cid: string) {
  const ref = db.doc(`companies/${cid}`);
  const company = await ref.get();
  const sub = company.get('billing.subscriptionCode');
  const token = company.get('billing.emailToken');
  if (sub && token) await paystack('POST', '/subscription/disable', { code: sub, token }).catch(() => undefined);
  const members = await ref.collection('members').listDocuments();
  await Promise.all(members.map((m) => db.doc(`users/${m.id}`).update({ companyIds: FieldValue.arrayRemove(cid) }).catch(() => undefined)));
  const customer = company.get('billing.customerCode');
  if (customer) await db.doc(`billingCustomers/${customer}`).delete().catch(() => undefined);
  const checkouts = await db.collection('checkouts').where('companyId', '==', cid).get();
  await Promise.all(checkouts.docs.map((d) => d.ref.delete()));
  await db.recursiveDelete(ref);
  await getStorage().bucket().deleteFiles({ prefix: `companies/${cid}/` }).catch(() => undefined);
}

/**
 * Signs this person out everywhere: refresh tokens stop working, and open apps
 * notice sessionsRevokedAt on their profile and sign out. The device that asked
 * signs straight back in with the password it just checked.
 */
export const signOutOtherDevices = onCall(async (req) => {
  const uid = requireAuth(req);
  const keep = typeof req.data?.keep === 'string' ? req.data.keep.slice(0, 64) : '';
  await getAuth().revokeRefreshTokens(uid);
  const after = (await getAuth().getUser(uid)).tokensValidAfterTime;
  const at = after ? Date.parse(after) : Date.now();
  await db.doc(`users/${uid}`).update({ sessionsRevokedAt: Timestamp.fromMillis(at) });
  const sessions = await db.collection(`users/${uid}/sessions`).listDocuments();
  await Promise.all(sessions.filter((s) => s.id !== keep).map((s) => s.delete()));
  const devices = await db.collection(`users/${uid}/devices`).listDocuments();
  await Promise.all(devices.filter((d) => d.id !== keep).map((d) => d.delete()));
  return { ok: true };
});

/** Google Play requires in-app account deletion. */
export const deleteAccount = onCall({ secrets: [PAYSTACK_SECRET] }, async (req) => {
  const uid = requireAuth(req);
  const user = await db.doc(`users/${uid}`).get();
  const cids: string[] = user.get('companyIds') ?? [];
  for (const cid of cids) {
    const role = await memberRole(cid, uid);
    if (role === 'owner') {
      const others = await db.collection(`companies/${cid}/members`).limit(2).get();
      if (others.size > 1) {
        const name = (await db.doc(`companies/${cid}`).get()).get('name');
        throw new HttpsError('failed-precondition', `You own ${name}. Hand over ownership or delete the company first.`);
      }
      await purgeCompany(cid);
    } else if (role) {
      await removeFromCompany(cid, uid);
    }
  }
  await db.recursiveDelete(db.doc(`users/${uid}`));
  await getAuth().deleteUser(uid);
  return { ok: true };
});

// ---------- billing (Paystack) ----------

// Local emulator only: simulates Paystack so the whole billing flow can be tested
// without a real account. Never active in production (FUNCTIONS_EMULATOR is unset there).
const MOCK_PAYSTACK = process.env.FUNCTIONS_EMULATOR === 'true' && process.env.PAYSTACK_MOCK === 'true';

async function mockPaystack(method: string, path: string, body: any) {
  if (path === '/plan') return { plan_code: `PLN_mock_${body.interval}` };
  if (path === '/transaction/initialize') {
    const reference = `mock_${crypto.randomBytes(6).toString('hex')}`;
    await db.doc(`_mockPaystack/${reference}`).set({ ...body, status: 'success' });
    return { authorization_url: `${body.callback_url}?reference=${reference}`, reference };
  }
  if (path.startsWith('/transaction/verify/')) {
    const reference = decodeURIComponent(path.split('/').pop()!);
    const t = (await db.doc(`_mockPaystack/${reference}`).get()).data();
    if (!t) throw new HttpsError('not-found', 'Unknown reference');
    return {
      reference,
      status: t.status,
      amount: t.amount,
      currency: t.currency,
      paid_at: new Date().toISOString(),
      channel: 'card',
      metadata: t.metadata,
      plan: t.plan,
      customer: { customer_code: `CUS_mock_${t.metadata.companyId}` },
    };
  }
  if (path === '/subscription/disable') return {};
  if (path.endsWith('/manage/link')) return { link: 'https://paystack.com' };
  throw new HttpsError('unimplemented', `mock ${method} ${path}`);
}

async function paystack(method: 'GET' | 'POST', path: string, body?: unknown) {
  if (MOCK_PAYSTACK) return mockPaystack(method, path, body);
  const res = await fetch(`https://api.paystack.co${path}`, {
    method,
    headers: { Authorization: `Bearer ${PAYSTACK_SECRET.value()}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = (await res.json().catch(() => ({}))) as { status?: boolean; message?: string; data?: any };
  if (!res.ok || !json.status) {
    console.error('paystack error', method, path.split('?')[0], res.status, json.message);
    throw new HttpsError('unavailable', `Payment provider error: ${json.message ?? res.status}`);
  }
  return json.data;
}

function vatRate() {
  const r = Number(VAT_RATE.value());
  return Number.isFinite(r) && r >= 0 && r < 1 ? r : DEFAULT_VAT_RATE;
}

type Fx = { currency: string; rate: number; source: 'none' | 'fixed' | 'market' | 'test'; asOf: number };

/** The USD to billing-currency rate: fixed by config, or the market rate refreshed every 12 hours. */
async function exchangeRate(): Promise<Fx> {
  const currency = CURRENCY.value().toUpperCase();
  if (currency === 'USD') return { currency, rate: 1, source: 'none', asOf: Date.now() };
  const fixed = Number(FX_RATE.value());
  if (Number.isFinite(fixed) && fixed > 0) return { currency, rate: fixed, source: 'fixed', asOf: Date.now() };
  if (MOCK_PAYSTACK) return { currency, rate: 12.5, source: 'test', asOf: Date.now() };

  const ref = db.doc('config/exchangeRate');
  const cached = (await ref.get()).data() as { currency: string; rate: number; asOf: number } | undefined;
  if (cached?.currency === currency && Date.now() - cached.asOf < 12 * 3600_000) return { ...cached, source: 'market' };
  try {
    const res = await fetch('https://open.er-api.com/v6/latest/USD');
    const json = (await res.json()) as { result?: string; rates?: Record<string, number> };
    const rate = json.rates?.[currency];
    if (json.result !== 'success' || !rate || !Number.isFinite(rate) || rate <= 0) throw new Error('bad rate');
    const fresh = { currency, rate: Math.round(rate * 10000) / 10000, asOf: Date.now() };
    await ref.set(fresh);
    return { ...fresh, source: 'market' };
  } catch {
    // A rate up to 3 days old is still fair; beyond that, refuse to charge.
    if (cached?.currency === currency && Date.now() - cached.asOf < 72 * 3600_000) return { ...cached, source: 'market' };
    throw new HttpsError('unavailable', 'We could not get today’s exchange rate. Please try again in a few minutes.');
  }
}

/** What Paystack charges for a plan, VAT included, in the billing currency's minor unit. */
async function chargeAmount(plan: Plan) {
  const { total } = priceBreakdown(plan, vatRate());
  const fx = await exchangeRate();
  return { amount: fx.currency === 'USD' ? total : toLocalMinor(total, fx.rate), usdTotal: total, fx };
}

export const billingQuote = onCall(async (req) => {
  requireAuth(req);
  const fx = await exchangeRate();
  const amounts: Record<string, number> = {};
  for (const p of PLANS) amounts[p.id] = (await chargeAmount(p)).amount;
  return { currency: fx.currency, rate: fx.rate, source: fx.source, asOf: fx.asOf, amounts };
});

/** Creates Paystack plans the first time they are needed, with VAT included in the amount. */
async function planCode(planId: PlanId): Promise<string> {
  const plan = planById(planId)!;
  const { amount: total, fx } = await chargeAmount(plan);
  const currency = fx.currency;
  // A new rate gives a new plan; existing subscribers keep renewing at the amount they signed up for.
  const key = `${planId}_${currency}_${total}`;
  const cfg = db.doc('config/paystackPlans');
  const existing = (await cfg.get()).get(key);
  if (existing) return existing;
  const created = await paystack('POST', '/plan', {
    name: `Hub CO ${plan.name}`,
    interval: plan.paystackInterval,
    amount: total,
    currency,
    description: `Hub CO ${plan.name} plan, ${plan.priceUsd} USD plus VAT`,
  });
  await cfg.set({ [key]: created.plan_code }, { merge: true });
  return created.plan_code;
}

export const startCheckout = onCall({ secrets: [PAYSTACK_SECRET] }, async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  const planId = req.data?.planId as PlanId;
  if (!planById(planId)) throw new HttpsError('invalid-argument', 'Unknown plan.');
  // 'card' starts a subscription that renews itself (Paystack only renews cards).
  // 'once' pays for one period with any method (mobile money, bank transfer, card) and does not renew.
  const method = req.data?.method === 'once' ? 'once' : 'card';
  if (!can(await requireRole(cid, uid), 'billing.manage')) throw new HttpsError('permission-denied', 'Only the owner manages billing.');
  const company = await db.doc(`companies/${cid}`).get();
  if (company.get('plan.status') === 'active' && !company.get('plan.cancelAtPeriodEnd')) {
    throw new HttpsError('failed-precondition', 'Your plan already renews automatically. Turn off auto-renew first to pay another way.');
  }
  const email = (await getAuth().getUser(uid)).email;
  if (!email) throw new HttpsError('failed-precondition', 'Your account needs an email address for receipts.');
  const plan = planById(planId)!;
  const { amount: total, usdTotal, fx } = await chargeAmount(plan);
  const data = await paystack('POST', '/transaction/initialize', {
    email,
    amount: total,
    currency: fx.currency,
    ...(method === 'card' ? { plan: await planCode(planId) } : { channels: ['mobile_money', 'card', 'bank_transfer', 'apple_pay'] }),
    callback_url: `${APP_URL.value()}/app/billing/return`,
    metadata: { companyId: cid, planId, uid, usdTotal, rate: fx.rate, method },
  });
  // The charge is only honoured if it matches this record (see activateFromCharge).
  await db.doc(`checkouts/${data.reference}`).set({
    companyId: cid,
    planId,
    amount: total,
    currency: fx.currency,
    usdTotal,
    uid,
    method,
    createdAt: FieldValue.serverTimestamp(),
  });
  return { url: data.authorization_url as string, reference: data.reference as string };
});

/** Which plan a Paystack plan code belongs to, and its amount, from the plans we created. */
async function knownPlan(code: string | undefined): Promise<{ planId: PlanId; currency: string; amount: number } | null> {
  if (!code) return null;
  const cfg = (await db.doc('config/paystackPlans').get()).data() ?? {};
  const key = Object.entries(cfg).find(([, v]) => v === code)?.[0];
  if (!key) return null;
  const [planId, currency, amount] = key.split('_');
  if (!planById(planId as PlanId)) return null;
  return { planId: planId as PlanId, currency, amount: Number(amount) };
}

/**
 * Turns a successful Paystack charge into paid time. Everything in a charge's
 * metadata can be set by whoever makes the charge (the public key is in the
 * page), so the amount and currency are checked against what we asked for:
 * either the checkout we started, or one of our own subscription plans.
 */
async function activateFromCharge(charge: any) {
  if (charge?.status && charge.status !== 'success') return;
  const reference = String(charge?.reference ?? '');
  if (!reference) return;
  const customerCode: string | undefined = charge?.customer?.customer_code;
  const planCodeUsed: string | undefined = typeof charge.plan === 'object' ? charge.plan?.plan_code : charge.plan;

  let companyId: string | undefined;
  let planId: PlanId | undefined;
  let once = false;
  const checkout = await db.doc(`checkouts/${reference}`).get();
  if (checkout.exists) {
    if (charge.currency !== checkout.get('currency') || Number(charge.amount) < checkout.get('amount')) {
      console.error('charge does not match its checkout', reference, charge.amount, charge.currency);
      return;
    }
    companyId = checkout.get('companyId');
    planId = checkout.get('planId');
    once = checkout.get('method') === 'once';
  } else {
    // Renewals: Paystack charges the saved card on one of our plans.
    const known = await knownPlan(planCodeUsed);
    if (!known || known.currency !== charge.currency || Number(charge.amount) < known.amount) {
      console.warn('ignored a charge that is not for a Hub CO plan', reference);
      return;
    }
    planId = known.planId;
    if (customerCode) companyId = (await db.doc(`billingCustomers/${customerCode}`).get()).get('companyId');
    companyId = companyId ?? charge?.metadata?.companyId;
  }
  if (!companyId || typeof companyId !== 'string') return;
  const ref = db.doc(`companies/${companyId}`);
  const snap = await ref.get();
  if (!snap.exists) return;
  const plan = planById(planId!) ?? PLANS[0];
  planId = plan.id;
  const pending = customerCode ? await db.doc(`pendingSubscriptions/${customerCode}`).get() : null;

  const paidAt = Date.parse(charge.paid_at ?? charge.paidAt ?? '') || Date.now();
  const prevEnd = (snap.get('plan.currentPeriodEnd') as Timestamp | null)?.toMillis() ?? 0;
  const start = Math.max(paidAt, prevEnd);
  const end = new Date(start);
  end.setMonth(end.getMonth() + plan.months);

  const processed = ref.collection('payments').doc(reference);
  let fresh = false;
  await db.runTransaction(async (tx) => {
    fresh = false;
    if ((await tx.get(processed)).exists) return; // webhook and redirect both report the same charge
    tx.set(processed, {
      reference,
      amount: charge.amount,
      currency: charge.currency,
      usdTotal: charge?.metadata?.usdTotal ?? null,
      planId,
      paidAt: Timestamp.fromMillis(paidAt),
      channel: charge.channel ?? null,
      method: once ? 'once' : 'card',
    });
    tx.update(ref, {
      'plan.status': 'active',
      'plan.planId': planId,
      'plan.currentPeriodEnd': Timestamp.fromDate(end),
      // A one-off payment adds time but never renews, so the plan ends unless paid again.
      'plan.cancelAtPeriodEnd': once,
      'plan.renewal': once ? 'manual' : 'auto',
      ...(customerCode ? { 'billing.customerCode': customerCode } : {}),
      ...(pending?.exists && !once ? { 'billing.subscriptionCode': pending.get('subscriptionCode'), 'billing.emailToken': pending.get('emailToken') } : {}),
    });
    if (customerCode) tx.set(db.doc(`billingCustomers/${customerCode}`), { companyId });
    if (pending?.exists && !once) tx.delete(pending.ref);
    fresh = true;
  });
  if (fresh) await audit(companyId, null, 'payment.received', { planId, amount: Number(charge.amount), currency: charge.currency, reference });
}

/** Called when the browser returns from Paystack, so access starts without waiting for the webhook. */
export const verifyCheckout = onCall({ secrets: [PAYSTACK_SECRET] }, async (req) => {
  const uid = requireAuth(req);
  const reference = str(req.data?.reference, 'reference', 100);
  // Check the reference is one of ours, for this person's company, before asking Paystack,
  // so made-up references cannot be used to spam Paystack with lookups.
  const checkout = await db.doc(`checkouts/${reference}`).get();
  const cid = checkout.get('companyId') as string | undefined;
  if (!cid || !(await memberRole(cid, uid))) throw new HttpsError('permission-denied', 'This payment is not for your company.');
  const tx = await paystack('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
  if (tx.status !== 'success') return { status: tx.status as string, companyId: cid };
  await activateFromCharge(tx);
  return { status: 'success', companyId: cid };
});

export const cancelSubscription = onCall({ secrets: [PAYSTACK_SECRET] }, async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  if (!can(await requireRole(cid, uid), 'billing.manage')) throw new HttpsError('permission-denied', 'Only the owner manages billing.');
  const ref = db.doc(`companies/${cid}`);
  const snap = await ref.get();
  const code = snap.get('billing.subscriptionCode');
  const token = snap.get('billing.emailToken');
  if (code && token) await paystack('POST', '/subscription/disable', { code, token });
  await ref.update({ 'plan.cancelAtPeriodEnd': true });
  await audit(cid, uid, 'billing.renewOff');
  return { ok: true };
});

export const billingPortal = onCall({ secrets: [PAYSTACK_SECRET] }, async (req) => {
  const uid = requireAuth(req);
  const cid = str(req.data?.companyId, 'company');
  if (!can(await requireRole(cid, uid), 'billing.manage')) throw new HttpsError('permission-denied', 'Only the owner manages billing.');
  const code = (await db.doc(`companies/${cid}`).get()).get('billing.subscriptionCode');
  if (!code) throw new HttpsError('failed-precondition', 'No card on file yet.');
  const link = await paystack('GET', `/subscription/${code}/manage/link`);
  return { url: link.link as string };
});

async function companyForCustomer(customer: string | undefined): Promise<FirebaseFirestore.DocumentReference | null> {
  if (!customer) return null;
  const cid = (await db.doc(`billingCustomers/${customer}`).get()).get('companyId');
  if (!cid) return null;
  const ref = db.doc(`companies/${cid}`);
  return (await ref.get()).exists ? ref : null;
}

export const paystackWebhook = onRequest({ secrets: [PAYSTACK_SECRET] }, async (req, res) => {
  const signature = req.get('x-paystack-signature') ?? '';
  const expected = crypto.createHmac('sha512', PAYSTACK_SECRET.value()).update(req.rawBody).digest('hex');
  const ok = signature.length === expected.length && crypto.timingSafeEqual(Buffer.from(signature), Buffer.from(expected));
  if (req.method !== 'POST' || !ok) {
    res.status(401).send('bad signature');
    return;
  }
  const { event, data } = req.body as { event: string; data: any };
  try {
    switch (event) {
      case 'charge.success':
        await activateFromCharge(data);
        break;
      case 'subscription.create': {
        const customer = data?.customer?.customer_code;
        const ref = await companyForCustomer(customer);
        const fields = { subscriptionCode: data?.subscription_code ?? null, emailToken: data?.email_token ?? null };
        if (ref) await ref.update({ 'billing.subscriptionCode': fields.subscriptionCode, 'billing.emailToken': fields.emailToken });
        // This can arrive before charge.success links the customer to a company.
        else if (customer) await db.doc(`pendingSubscriptions/${customer}`).set({ ...fields, at: FieldValue.serverTimestamp() });
        break;
      }
      case 'subscription.not_renew':
      case 'subscription.disable': {
        const ref = await companyForCustomer(data?.customer?.customer_code);
        if (ref) await ref.update({ 'plan.cancelAtPeriodEnd': true });
        break;
      }
      case 'invoice.payment_failed': {
        const ref = await companyForCustomer(data?.customer?.customer_code);
        if (ref) {
          await ref.update({ 'plan.status': 'past_due' });
          await audit(ref.id, null, 'payment.failed');
        }
        break;
      }
    }
  } catch (e) {
    console.error('webhook failed', event, e);
    res.status(500).send('retry');
    return;
  }
  res.status(200).send('ok');
});

/** Moves ended plans to a final state so the UI and rules agree. */
export const sweepPlans = onSchedule('every 6 hours', async () => {
  const now = Timestamp.now();
  const ended = await db.collection('companies').where('plan.status', '==', 'trialing').where('plan.trialEndsAt', '<', now).get();
  const writer = db.bulkWriter();
  ended.docs.forEach((d) => writer.update(d.ref, { 'plan.status': 'expired' }));
  const grace = Timestamp.fromMillis(Date.now() - 3 * DAY);
  for (const status of ['active', 'past_due', 'canceled']) {
    const q = await db.collection('companies').where('plan.status', '==', status).where('plan.currentPeriodEnd', '<', status === 'canceled' ? now : grace).get();
    q.docs.forEach((d) => writer.update(d.ref, { 'plan.status': 'expired' }));
  }
  await writer.close();
});

/**
 * Older member profiles kept the email address where every teammate could read
 * it. Moves it to memberEmails (managers and up only) the next time the
 * profile is written, which happens whenever that person opens the app.
 */
export const moveMemberEmail = onDocumentWritten('companies/{cid}/members/{uid}', async (event) => {
  const after = event.data?.after;
  if (!after?.exists || after.get('email') === undefined) return;
  const { cid, uid } = event.params;
  // Use the sign-in address, not the copy from the profile, which the person could edit.
  const authEmail = await getAuth().getUser(uid).then((u) => u.email ?? '').catch(() => '');
  const email = authEmail.toLowerCase();
  const batch = db.batch();
  batch.set(db.doc(`companies/${cid}/memberEmails/${uid}`), { email }, { merge: true });
  batch.update(after.ref, { email: FieldValue.delete() });
  await batch.commit();
});

// ---------- notifications ----------

/**
 * Sends a push notification without any message content: the server cannot
 * read messages, so it only says who wrote and where.
 */
export const notifyOnMessage = onDocumentCreated('companies/{cid}/channels/{chId}/messages/{mid}', async (event) => {
  const { cid, chId } = event.params;
  const msg = event.data?.data();
  if (!msg) return;
  const ch = await db.doc(`companies/${cid}/channels/${chId}`).get();
  const all: string[] = (ch.get('memberIds') ?? []).filter((u: string) => u !== msg.senderId).slice(0, 200);
  if (!all.length) return;
  const mutes = await db.getAll(...all.map((u) => db.doc(`companies/${cid}/members/${u}/mutes/${chId}`)));
  const recipients = all.filter((_, i) => !mutes[i].exists);
  if (!recipients.length) return;
  const [sender, company] = await Promise.all([db.doc(`companies/${cid}/members/${msg.senderId}`).get(), db.doc(`companies/${cid}`).get()]);
  const tokenDocs = await Promise.all(recipients.map((u) => db.collection(`users/${u}/devices`).get()));
  const tokens: { token: string; ref: FirebaseFirestore.DocumentReference }[] = [];
  tokenDocs.forEach((q) => q.docs.forEach((d) => d.get('token') && d.get('enabled') !== false && tokens.push({ token: d.get('token'), ref: d.ref })));
  if (!tokens.length) return;
  const where = ch.get('kind') === 'dm' ? 'sent you a message' : `posted in #${ch.get('name')}`;
  const res = await getMessaging().sendEachForMulticast({
    tokens: tokens.map((t) => t.token),
    data: {
      title: company.get('name') ?? 'Hub CO',
      body: `${sender.get('displayName') ?? 'Someone'} ${where}`,
      url: `/app/${cid}/c/${chId}`,
      tag: `${cid}-${chId}`,
    },
    webpush: { headers: { Urgency: 'high' } },
  });
  // Clean up tokens for uninstalled apps.
  await Promise.all(
    res.responses.map((r, i) =>
      !r.success && /registration-token-not-registered|invalid-argument/.test(r.error?.code ?? '') ? tokens[i].ref.delete() : null,
    ),
  );
});

