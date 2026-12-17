import { describe, expect, it } from 'vitest';
import {
  WrongPasswordError,
  createIdentity,
  decryptFile,
  encryptFile,
  newChannelKey,
  open,
  openIdentity,
  resealIdentity,
  seal,
  unwrapChannelKey,
  wrapChannelKey,
  wrapContext,
} from '../../web/src/lib/crypto';
import { PLANS, hasAccess, priceBreakdown } from '../../shared/billing';
import { assignableRoles, can, outranks } from '../../shared/roles';

describe('end-to-end encryption', () => {
  it('opens the identity backup only with the right password', async () => {
    const { keys, backup } = await createIdentity('pw-one-long-enough');
    const reopened = await openIdentity(backup, keys.publicJwk, 'pw-one-long-enough');
    expect(reopened.fingerprint).toBe(keys.fingerprint);
    await expect(openIdentity(backup, keys.publicJwk, 'wrong')).rejects.toBeInstanceOf(WrongPasswordError);
    const resealed = await resealIdentity(backup, 'pw-one-long-enough', 'pw-two-long-enough');
    await expect(openIdentity(resealed, keys.publicJwk, 'pw-two-long-enough')).resolves.toBeTruthy();
    await expect(openIdentity(resealed, keys.publicJwk, 'pw-one-long-enough')).rejects.toBeInstanceOf(WrongPasswordError);
  }, 30000);

  it('wraps a channel key so only the intended member can open it', async () => {
    const [alice, bob, eve] = await Promise.all([createIdentity('a'), createIdentity('b'), createIdentity('e')]);
    const key = await newChannelKey();
    const ctx = wrapContext('acme', 'general', 1, 'bob');
    const wrapped = await wrapChannelKey(key, { uid: 'alice', keys: alice.keys }, bob.keys.publicJwk, ctx);
    const bobKey = await unwrapChannelKey(wrapped, bob.keys, ctx);
    const sealed = await seal(key, { text: 'hello' }, 'aad');
    expect(await open(bobKey, sealed, 'aad')).toEqual({ text: 'hello' });
    await expect(unwrapChannelKey(wrapped, eve.keys, ctx)).rejects.toThrow();
    // A wrap cannot be replayed into another channel or version.
    await expect(unwrapChannelKey(wrapped, bob.keys, wrapContext('acme', 'other', 1, 'bob'))).rejects.toThrow();
  }, 60000);

  it('detects tampering and moved messages', async () => {
    const key = await newChannelKey();
    const sealed = await seal(key, { text: 'pay 100' }, 'acme/general/m1/alice');
    const flipped = { ...sealed, ct: sealed.ct.slice(0, -4) + (sealed.ct.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA') };
    await expect(open(key, flipped, 'acme/general/m1/alice')).rejects.toThrow();
    await expect(open(key, sealed, 'acme/general/m1/mallory')).rejects.toThrow();
  });

  it('round-trips files', async () => {
    const data = new TextEncoder().encode('quarterly report').buffer;
    const { blob, secret } = await encryptFile(data);
    const back = await decryptFile(await blob.arrayBuffer(), secret, 'text/plain');
    expect(await back.text()).toBe('quarterly report');
  });
});

describe('pricing', () => {
  it('charges the agreed prices plus 20% VAT', () => {
    const totals = PLANS.map((p) => priceBreakdown(p, 0.2));
    expect(PLANS.map((p) => p.priceUsd)).toEqual([24, 150, 300]);
    expect(totals.map((t) => t.total)).toEqual([2880, 18000, 36000]);
    expect(totals.map((t) => t.vat)).toEqual([480, 3000, 6000]);
  });
  it('grants access during trial and paid periods only', () => {
    const now = Date.now();
    expect(hasAccess({ status: 'trialing', planId: null, trialEndsAt: now + 1000, currentPeriodEnd: null }, now)).toBe(true);
    expect(hasAccess({ status: 'trialing', planId: null, trialEndsAt: now - 1000, currentPeriodEnd: null }, now)).toBe(false);
    expect(hasAccess({ status: 'active', planId: 'monthly', trialEndsAt: 0, currentPeriodEnd: now - 86400000 }, now)).toBe(true); // grace
    expect(hasAccess({ status: 'active', planId: 'monthly', trialEndsAt: 0, currentPeriodEnd: now - 4 * 86400000 }, now)).toBe(false);
    expect(hasAccess({ status: 'expired', planId: 'monthly', trialEndsAt: 0, currentPeriodEnd: now + 1e9 }, now)).toBe(false);
  });
});

describe('roles', () => {
  it('follows the permission ladder', () => {
    expect(can('guest', 'channels.browsePublic')).toBe(false);
    expect(can('member', 'channels.createPrivate')).toBe(true);
    expect(can('member', 'channels.createPublic')).toBe(false);
    expect(can('manager', 'members.invite')).toBe(true);
    expect(can('admin', 'billing.manage')).toBe(false);
    expect(can('owner', 'billing.manage')).toBe(true);
    expect(assignableRoles('manager')).toEqual(['member', 'guest']);
    expect(assignableRoles('admin')).not.toContain('admin');
    expect(outranks('admin', 'owner')).toBe(false);
  });
});
