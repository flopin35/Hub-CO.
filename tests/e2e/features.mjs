// Proves the three headline features with two real browsers against the local emulators:
// channels, file sharing, and that the server only ever stores ciphertext.
//   SITE=http://localhost:5173 node tests/e2e/features.mjs
// Needs the emulators and the web dev server running (see README, "Run it locally").
import { chromium } from '@playwright/test';
import { writeFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SITE = process.env.SITE ?? 'http://localhost:5173';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(SITE)) throw new Error('This test edits the database directly. Run it against the local emulators only.');
const FS = 'http://127.0.0.1:8080/v1/projects/demo-hubco/databases/(default)/documents';
const admin = { Authorization: 'Bearer owner', 'content-type': 'application/json' }; // emulator-only admin access
const stamp = Date.now().toString(36);
const secret = `secret-text-${stamp}`;
const fileText = `secret-file-${stamp} `.repeat(200);
const dir = mkdtempSync(join(tmpdir(), 'hubco-'));
const fileName = `payroll-${stamp}.txt`;
writeFileSync(join(dir, fileName), fileText);

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failed++;
};
const get = async (p) => (await fetch(`${FS}/${p}`, { headers: admin })).json();

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
async function person(name) {
  const page = await (await browser.newContext({ viewport: { width: 1280, height: 820 }, acceptDownloads: true })).newPage();
  page.setDefaultTimeout(30000);
  return { name, page, email: `${name.toLowerCase()}-${stamp}@example.com` };
}
async function signUp(p) {
  await p.page.goto(`${SITE}/signup`);
  await p.page.getByLabel('Your name').fill(p.name);
  await p.page.getByLabel('Work email').fill(p.email);
  await p.page.getByLabel('Password', { exact: true }).fill(`Pw-${stamp}-long!9`);
  await p.page.getByRole('checkbox').check();
  await p.page.getByRole('button', { name: 'Create account' }).click();
  await p.page.getByLabel('Company name').waitFor();
}

const alice = await person('Alice');
const bob = await person('Bob');
try {
  await Promise.all([signUp(alice), signUp(bob)]);
  const a = alice.page;
  const b = bob.page;
  await a.getByLabel('Company name').fill(`Test ${stamp}`);
  await a.getByRole('button', { name: 'Create company' }).click();
  await a.waitForURL(/\/app\/[^/]+\/c\/general/);
  const cid = a.url().match(/\/app\/([^/]+)\//)[1];
  await a.getByRole('textbox', { name: 'Message #general' }).waitFor();
  await a.waitForTimeout(800);
  if (await a.getByRole('dialog').isVisible()) await a.keyboard.press('Escape');

  // Bob joins through an invite link.
  await a.getByRole('button', { name: 'Invite people' }).first().click();
  await a.getByRole('button', { name: 'Create invite link' }).click();
  const link = await a.getByLabel('Invite link').inputValue();
  await a.getByRole('button', { name: 'Done' }).click();
  await b.goto(link);
  await b.getByRole('button', { name: /^Join / }).click();
  await b.waitForURL(/\/c\/general/);

  // Channels: Alice makes one, Bob finds and joins it.
  await a.getByRole('button', { name: 'Add a channel' }).click();
  await a.getByRole('menuitem', { name: /create/i }).click();
  await a.getByLabel('Name', { exact: true }).fill('launch-plan');
  await a.getByRole('button', { name: 'Create channel' }).click();
  await a.getByRole('textbox', { name: 'Message #launch-plan' }).waitFor();
  const chId = a.url().match(/\/c\/([^/?#]+)/)[1];
  await b.goto(`${SITE}/app/${cid}/c/${chId}`);
  await b.getByRole('button', { name: /^Join/ }).first().click();
  await b.getByRole('textbox', { name: 'Message #launch-plan' }).waitFor();
  check('channels: created by one person and joined by another', true);

  // Messages, both ways.
  const boxA = a.getByRole('textbox', { name: 'Message #launch-plan' });
  await boxA.fill(secret);
  await boxA.press('Enter');
  await b.locator('.msg', { hasText: secret }).waitFor();
  const boxB = b.getByRole('textbox', { name: 'Message #launch-plan' });
  await boxB.fill(`reply ${secret}`);
  await boxB.press('Enter');
  await a.locator('.msg', { hasText: `reply ${secret}` }).waitFor();
  check('messages: each person reads the other', true);

  // Files.
  await a.locator('input[type=file]').setInputFiles(join(dir, fileName));
  await a.getByRole('button', { name: /^Send/ }).click();
  const att = b.getByRole('button', { name: new RegExp(`Download ${fileName}`) });
  await att.waitFor();
  const [dl] = await Promise.all([b.waitForEvent('download'), att.click()]);
  check('files: the other person downloads an identical copy', readFileSync(await dl.path(), 'utf8') === fileText);

  // What the server holds.
  const stored = JSON.stringify([await get(`companies/${cid}/channels/${chId}`), await get(`companies/${cid}/channels/${chId}/messages`), await get(`companies/${cid}/channels/${chId}/keys`)]);
  check('server: messages exist but hold no readable text or file name', stored.includes('"ct"') && !stored.includes(secret) && !stored.includes(fileName));
  const list = await (await fetch(`http://127.0.0.1:9199/v0/b/demo-hubco.appspot.com/o?prefix=${encodeURIComponent(`companies/${cid}/`)}`, { headers: admin })).json();
  const path = list.items?.[0]?.name;
  const raw = path ? Buffer.from(await (await fetch(`http://127.0.0.1:9199/v0/b/demo-hubco.appspot.com/o/${encodeURIComponent(path)}?alt=media`, { headers: admin })).arrayBuffer()) : Buffer.alloc(0);
  check('server: the stored file is ciphertext', raw.length === fileText.length + 16 && !raw.includes(`secret-file-${stamp}`), `${raw.length} bytes`);

  // Safety numbers must match, and must change if the server swaps someone's key.
  const uids = (await get(`companies/${cid}/members`)).documents.map((d) => ({ uid: d.name.split('/').pop(), name: d.fields.displayName.stringValue }));
  const A = uids.find((u) => u.name === 'Alice').uid;
  const B = uids.find((u) => u.name === 'Bob').uid;
  const dm = `dm_${[A, B].sort().join('_')}`;
  await a.getByRole('button', { name: 'New direct message' }).click();
  await a.getByRole('dialog').getByRole('button', { name: /Bob/ }).click();
  await a.waitForURL(new RegExp(dm));
  await b.goto(`${SITE}/app/${cid}/c/${dm}`);
  const number = async (page) => {
    if (!(await page.locator('.panel .fingerprint').isVisible())) await page.getByRole('button', { name: /End-to-end encrypted/ }).click();
    return page.locator('.panel .fingerprint').getAttribute('aria-label');
  };
  const before = await number(a);
  check('safety number: the same on both screens', before === (await number(b)));
  await b.context().close();
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const j = await crypto.subtle.exportKey('jwk', pair.publicKey);
  const evil = JSON.stringify({ crv: j.crv, kty: j.kty, x: j.x, y: j.y });
  await fetch(`${FS}/companies/${cid}/members/${B}?updateMask.fieldPaths=publicKey`, { method: 'PATCH', headers: admin, body: JSON.stringify({ fields: { publicKey: { stringValue: evil } } }) });
  await a.waitForTimeout(2500);
  check('safety number: changes when the server swaps a key', before !== (await number(a)));
  check('safety number: the swapped key is flagged', await a.locator('.panel [role=alert]').isVisible());
} catch (e) {
  check('run finished', false, e.message.split('\n')[0]);
  await alice.page.screenshot({ path: join(dir, 'alice.png') }).catch(() => undefined);
  await bob.page.screenshot({ path: join(dir, 'bob.png') }).catch(() => undefined);
  console.log('screenshots in', dir);
} finally {
  await browser.close();
}
process.exit(failed ? 1 : 0);
