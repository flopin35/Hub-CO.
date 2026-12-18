/**
 * End-to-end encryption for Hub CO.
 *
 * - Every user has an ECDH P-256 identity key pair. The public half is published,
 *   the private half never leaves the device unencrypted. A copy is stored on the
 *   server wrapped with a key derived from the user's password (PBKDF2-SHA256), so
 *   the user can sign in on a new device.
 * - Every channel has a random AES-256-GCM key per key version. It is wrapped for
 *   each member with ECDH(sender identity, member identity) -> HKDF -> AES-GCM.
 * - Messages and files are encrypted with the channel key. The server only ever
 *   stores ciphertext, so neither Hub CO nor another company can read them.
 */

const subtle = globalThis.crypto.subtle;
const enc = new TextEncoder();
const dec = new TextDecoder();

export const PBKDF2_ITERATIONS = 600_000;

// ---------- encoding helpers ----------

export function toB64(buf: ArrayBuffer | Uint8Array): string {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export function fromB64(b64: string): Uint8Array<ArrayBuffer> {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function randomBytes(n: number): Uint8Array<ArrayBuffer> {
  return globalThis.crypto.getRandomValues(new Uint8Array(n));
}

// ---------- identity keys ----------

export interface IdentityKeys {
  privateKey: CryptoKey; // non-extractable on device
  publicJwk: string; // canonical JSON of the public JWK
  fingerprint: string;
}

const ECDH = { name: 'ECDH', namedCurve: 'P-256' } as const;

function canonicalPublicJwk(jwk: JsonWebKey): string {
  return JSON.stringify({ crv: jwk.crv, kty: jwk.kty, x: jwk.x, y: jwk.y });
}

export async function fingerprintOf(publicJwk: string): Promise<string> {
  const hash = new Uint8Array(await subtle.digest('SHA-256', enc.encode(publicJwk)));
  // 12 groups of 5 digits, like a safety number. Easy to read out loud.
  const groups: string[] = [];
  for (let i = 0; i < 12; i++) {
    const n = ((hash[i * 2] << 16) | (hash[i * 2 + 1] << 8) | hash[24 + (i % 8)]) % 100000;
    groups.push(String(n).padStart(5, '0'));
  }
  return groups.join(' ');
}

export interface KeyBackup {
  v: 1;
  salt: string;
  iv: string;
  ct: string;
  iter: number;
}

/** Creates a new identity and its password-protected backup. */
export async function createIdentity(password: string): Promise<{ keys: IdentityKeys; backup: KeyBackup }> {
  const pair = (await subtle.generateKey(ECDH, true, ['deriveKey', 'deriveBits'])) as CryptoKeyPair;
  const publicJwk = canonicalPublicJwk(await subtle.exportKey('jwk', pair.publicKey));
  const pkcs8 = await subtle.exportKey('pkcs8', pair.privateKey);
  const backup = await sealWithPassword(new Uint8Array(pkcs8), password);
  const privateKey = await subtle.importKey('pkcs8', pkcs8, ECDH, false, ['deriveKey', 'deriveBits']);
  return { keys: { privateKey, publicJwk, fingerprint: await fingerprintOf(publicJwk) }, backup };
}

async function passwordKey(password: string, salt: Uint8Array<ArrayBuffer>, iter: number) {
  const base = await subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iter },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function sealWithPassword(data: Uint8Array<ArrayBuffer>, password: string): Promise<KeyBackup> {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const key = await passwordKey(password, salt, PBKDF2_ITERATIONS);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('hubco-identity-v1') }, key, data);
  return { v: 1, salt: toB64(salt), iv: toB64(iv), ct: toB64(ct), iter: PBKDF2_ITERATIONS };
}

export class WrongPasswordError extends Error {
  constructor() {
    super('This password cannot unlock your message key.');
  }
}

/** Opens the backup. Throws WrongPasswordError if the password does not match. */
export async function openIdentity(backup: KeyBackup, publicJwk: string, password: string): Promise<IdentityKeys> {
  const key = await passwordKey(password, fromB64(backup.salt), backup.iter);
  let pkcs8: ArrayBuffer;
  try {
    pkcs8 = await subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(backup.iv), additionalData: enc.encode('hubco-identity-v1') },
      key,
      fromB64(backup.ct),
    );
  } catch {
    throw new WrongPasswordError();
  }
  const privateKey = await subtle.importKey('pkcs8', pkcs8, ECDH, false, ['deriveKey', 'deriveBits']);
  return { privateKey, publicJwk, fingerprint: await fingerprintOf(publicJwk) };
}

/** Re-seals an existing backup under a new password (for password changes). */
export async function resealIdentity(backup: KeyBackup, oldPassword: string, newPassword: string): Promise<KeyBackup> {
  const key = await passwordKey(oldPassword, fromB64(backup.salt), backup.iter);
  let pkcs8: ArrayBuffer;
  try {
    pkcs8 = await subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64(backup.iv), additionalData: enc.encode('hubco-identity-v1') },
      key,
      fromB64(backup.ct),
    );
  } catch {
    throw new WrongPasswordError();
  }
  return sealWithPassword(new Uint8Array(pkcs8), newPassword);
}

// ---------- channel keys ----------

export interface WrappedKey {
  iv: string;
  ct: string;
  fromUid: string;
  fromPub: string; // sender's public JWK at the time of wrapping
}

async function pairwiseKey(myPrivate: CryptoKey, theirPublicJwk: string, context: string) {
  const theirs = await subtle.importKey('jwk', JSON.parse(theirPublicJwk), ECDH, false, []);
  const bits = await subtle.deriveBits({ name: 'ECDH', public: theirs }, myPrivate, 256);
  const hkdf = await subtle.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode('hubco-wrap-v1'), info: enc.encode(context) },
    hkdf,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export async function newChannelKey(): Promise<CryptoKey> {
  return subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']) as Promise<CryptoKey>;
}

/** context binds the wrap to one channel, key version and recipient. */
export function wrapContext(companyId: string, channelId: string, version: number, recipientUid: string) {
  return `${companyId}/${channelId}/v${version}/${recipientUid}`;
}

export async function wrapChannelKey(
  channelKey: CryptoKey,
  me: { uid: string; keys: IdentityKeys },
  recipientPublicJwk: string,
  context: string,
): Promise<WrappedKey> {
  const raw = await subtle.exportKey('raw', channelKey);
  const k = await pairwiseKey(me.keys.privateKey, recipientPublicJwk, context);
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(context) }, k, raw);
  return { iv: toB64(iv), ct: toB64(ct), fromUid: me.uid, fromPub: me.keys.publicJwk };
}

/**
 * A public fingerprint of a channel key, stored on the channel when the key is
 * made. Devices check every key they receive against it, so a copy planted by
 * someone else (or by the server) is rejected instead of used.
 */
export async function keyCommitment(channelKey: CryptoKey, companyId: string, channelId: string, version: number): Promise<string> {
  const raw = new Uint8Array(await subtle.exportKey('raw', channelKey));
  const label = enc.encode(`hubco-key-v1|${companyId}|${channelId}|${version}|`);
  const buf = new Uint8Array(label.length + raw.length);
  buf.set(label);
  buf.set(raw, label.length);
  const h = new Uint8Array(await subtle.digest('SHA-256', buf));
  return Array.from(h, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function unwrapChannelKey(wrapped: WrappedKey, me: IdentityKeys, context: string): Promise<CryptoKey> {
  const k = await pairwiseKey(me.privateKey, wrapped.fromPub, context);
  const raw = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(wrapped.iv), additionalData: enc.encode(context) },
    k,
    fromB64(wrapped.ct),
  );
  return subtle.importKey('raw', raw, { name: 'AES-GCM' }, true, ['encrypt', 'decrypt']);
}

// ---------- messages ----------

export interface Sealed {
  iv: string;
  ct: string;
}

export async function seal(key: CryptoKey, payload: unknown, aad: string): Promise<Sealed> {
  const iv = randomBytes(12);
  const ct = await subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: enc.encode(aad) },
    key,
    enc.encode(JSON.stringify(payload)),
  );
  return { iv: toB64(iv), ct: toB64(ct) };
}

export async function open<T>(key: CryptoKey, sealed: Sealed, aad: string): Promise<T> {
  const pt = await subtle.decrypt(
    { name: 'AES-GCM', iv: fromB64(sealed.iv), additionalData: enc.encode(aad) },
    key,
    fromB64(sealed.ct),
  );
  return JSON.parse(dec.decode(pt)) as T;
}

// ---------- files ----------

export interface FileSecret {
  key: string; // raw AES key, base64
  iv: string;
}

export async function encryptFile(data: ArrayBuffer): Promise<{ blob: Blob; secret: FileSecret }> {
  const key = (await subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt'])) as CryptoKey;
  const iv = randomBytes(12);
  const ct = await subtle.encrypt({ name: 'AES-GCM', iv }, key, data);
  const raw = await subtle.exportKey('raw', key);
  return { blob: new Blob([ct], { type: 'application/octet-stream' }), secret: { key: toB64(raw), iv: toB64(iv) } };
}

export async function decryptFile(data: ArrayBuffer, secret: FileSecret, mime: string): Promise<Blob> {
  const key = await subtle.importKey('raw', fromB64(secret.key), { name: 'AES-GCM' }, false, ['decrypt']);
  const pt = await subtle.decrypt({ name: 'AES-GCM', iv: fromB64(secret.iv) }, key, data);
  return new Blob([pt], { type: mime || 'application/octet-stream' });
}
