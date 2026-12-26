// Live check of the headline features with two throwaway accounts in real browsers:
// channels, messages, a small file, a file of exactly 25 MB, and that nothing readable
// leaves the browser. Deletes both accounts and the company at the end.
//   SITE=https://hub-co-blond.vercel.app node tests/live/features.mjs
// Optional: CHROMIUM=/path/to/chrome, RELOAD_CREATOR=1 for builds without the join fix,
// BUILD_DIR=/path/to/dist to try an unreleased build at the live address (only in these test browsers)
import { chromium } from '@playwright/test';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const SITE = process.env.SITE ?? 'https://hub-co-blond.vercel.app';
const stamp = Date.now().toString(36);
const secret = `secret-text-${stamp}`;
const dir = mkdtempSync(join(tmpdir(), 'hubco-live-'));
const sha = (b) => createHash('sha256').update(b).digest('hex');
const small = { name: `small-${stamp}.txt`, data: Buffer.from(`secret-file-${stamp} `.repeat(100)) };
const big = { name: `big-${stamp}.bin`, data: randomBytes(25 * 1024 * 1024) };
const over = { name: `over-${stamp}.bin`, data: Buffer.alloc(25 * 1024 * 1024 + 1, 1) };
for (const f of [small, big, over]) writeFileSync(join(dir, f.name), f.data);

let failed = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ` (${extra})` : ''}`);
  if (!ok) failed++;
};
const proxy = process.env.HTTPS_PROXY ? { proxy: { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } } : {};
const browser = await chromium.launch({ ...(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {}), ...proxy });
const leaks = [];
const problems = [];
let sentBytes = 0;

async function person(name) {
  const build = process.env.BUILD_DIR;
  const context = await browser.newContext({ viewport: { width: 1280, height: 820 }, acceptDownloads: true, ...(build ? { serviceWorkers: 'block' } : {}) });
  if (build) {
    const types = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.woff': 'font/woff', '.webmanifest': 'application/manifest+json' };
    await context.route(`${SITE}/**`, (r) => {
      const file = join(build, normalize(new URL(r.request().url()).pathname));
      const hit = extname(file) && existsSync(file);
      return r.fulfill({ body: readFileSync(hit ? file : join(build, 'index.html')), contentType: hit ? (types[extname(file)] ?? 'application/octet-stream') : 'text/html' });
    });
  }
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on('pageerror', (e) => problems.push(`${name}: ${e.message.slice(0, 200)}`));
  page.on('console', (m) => m.type() === 'error' && problems.push(`${name}: ${m.text().slice(0, 200)}`));
  page.on('request', (r) => {
    const body = r.postDataBuffer();
    if (!body) return;
    sentBytes += body.length;
    const text = body.length < 2e6 ? body.toString('latin1') : '';
    for (const s of [secret, small.name, big.name]) if (text.includes(s) || text.includes(encodeURIComponent(s))) leaks.push(`${s} to ${new URL(r.url()).host}`);
  });
  return { name, page, email: `hubco-live-${stamp}-${name.toLowerCase()}@example.com`, made: false, uid: '' };
}
async function signUp(p) {
  await p.page.goto(`${SITE}/signup`);
  await p.page.getByLabel('Your name').fill(p.name);
  await p.page.getByLabel('Work email').fill(p.email);
  await p.page.getByLabel('Password', { exact: true }).fill(`Pw-${stamp}-long!9`);
  await p.page.getByRole('checkbox').check();
  await p.page.getByRole('button', { name: 'Create account' }).click();
  p.made = true;
  await p.page.getByLabel('Company name').waitFor({ timeout: 45000 });
}
let cid = '';
async function remove(p) {
  if (!p.made) return;
  try {
    p.uid = await p.page.evaluate(() => new Promise((res) => {
      const r = indexedDB.open('firebaseLocalStorageDb');
      r.onsuccess = () => {
        const q = r.result.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').getAll();
        q.onsuccess = () => res(q.result.find((x) => x.value?.uid)?.value.uid ?? '');
        q.onerror = () => res('');
      };
      r.onerror = () => res('');
    }));
    if (!cid) throw new Error('no company was made, so the settings page is not reachable');
    await p.page.goto(`${SITE}/app/${cid}/settings/account`);
    await p.page.getByRole('button', { name: /Delete my account/ }).click();
    await p.page.getByRole('dialog').getByRole('button', { name: 'Delete account' }).click();
    await p.page.waitForURL((u) => !u.pathname.startsWith('/app'), { timeout: 45000 });
    console.log(`cleanup: ${p.name}'s test account deleted`);
  } catch (e) {
    failed++;
    console.log(`cleanup FAILED, delete ${p.email} by hand: ${e.message.split('\n')[0]}`);
  }
}

const alice = await person('Alice');
const bob = await person('Bob');
const a = alice.page;
const b = bob.page;
const stored = []; // files exactly as the server hands them out
b.on('response', (r) => /\/o\/.*alt=media/.test(r.url()) && r.request().method() === 'GET' && stored.push(r.body().catch(() => null)));
async function sendFile(f) {
  await a.locator('input[type=file]').setInputFiles(join(dir, f.name));
  const t = Date.now();
  await a.getByRole('button', { name: /^Send/ }).click();
  const att = b.getByRole('button', { name: new RegExp(`Download ${f.name}`) });
  await att.waitFor({ timeout: 90000 });
  const up = Date.now() - t;
  const [dl] = await Promise.all([b.waitForEvent('download', { timeout: 90000 }), att.click()]);
  return { same: sha(readFileSync(await dl.path())) === sha(f.data), note: `sent in ${(up / 1000).toFixed(1)} s` };
}
try {
  await Promise.all([signUp(alice), signUp(bob)]);
  check('sign up: two accounts', true);
  await a.getByLabel('Company name').fill(`Live test ${stamp}`);
  await a.getByRole('button', { name: 'Create company' }).click();
  await a.waitForURL(/\/app\/[^/]+\/c\/general/, { timeout: 45000 });
  cid = a.url().match(/\/app\/([^/]+)\//)[1];
  await a.getByRole('textbox', { name: 'Message #general' }).waitFor();
  await a.waitForTimeout(1200);
  if (await a.getByRole('dialog').isVisible()) await a.keyboard.press('Escape');
  await a.getByRole('button', { name: 'Invite people' }).first().click();
  await a.getByRole('button', { name: 'Create invite link' }).click();
  const link = await a.getByLabel('Invite link').inputValue();
  await a.getByRole('button', { name: 'Done' }).click();
  await b.goto(link);
  await b.getByRole('button', { name: /^Join / }).click();
  await b.waitForURL(/\/c\/general/);
  check('invite: second person joined the company', true);

  await a.getByRole('button', { name: 'Add a channel' }).click();
  await a.getByRole('menuitem', { name: 'Create a channel' }).click();
  await a.getByLabel('Name', { exact: true }).fill('launch-plan');
  await a.getByRole('button', { name: 'Create channel' }).click();
  const boxA = a.getByRole('textbox', { name: 'Message #launch-plan' });
  await boxA.waitFor();
  // Bob joins from the channel list, so this also works on builds without the join fix.
  await b.getByRole('button', { name: 'Add a channel' }).click();
  await b.getByRole('menuitem', { name: 'Browse channels' }).click();
  await b.getByRole('dialog').getByRole('button', { name: /launch-plan/ }).click();
  const boxB = b.getByRole('textbox', { name: 'Message #launch-plan' });
  await b.waitForURL((u) => a.url().endsWith(u.pathname));
  // Builds from before the join fix only share the key after the creator reloads.
  if (process.env.RELOAD_CREATOR === '1') {
    await a.reload();
    await boxA.waitFor();
  }
  await boxB.waitFor();
  await b.waitForTimeout(1500);
  await b.reload();
  await boxB.waitFor();
  check('channels: created by one, joined by the other', true);
  await boxA.fill(secret);
  await boxA.press('Enter');
  await b.locator('.msg', { hasText: secret }).waitFor();
  await boxB.fill(`reply ${secret}`);
  await boxB.press('Enter');
  await a.locator('.msg', { hasText: `reply ${secret}` }).waitFor();
  check('messages: both directions', true);
  const s = await sendFile(small);
  check('files: small file arrives identical', s.same, s.note);
  const l = await sendFile(big);
  check('files: a 25 MB file arrives identical', l.same, l.note);
  await a.locator('input[type=file]').setInputFiles(join(dir, over.name));
  await a.getByText(/25 MB/).first().waitFor({ timeout: 8000 }).then(() => check('files: over 25 MB is refused with a message', true), () => check('files: over 25 MB is refused with a message', false));
  const raw = (await Promise.all(stored)).find((x) => x?.length === small.data.length + 16);
  check('encryption: the file on the server is scrambled', !!raw && !raw.includes(`secret-file-${stamp}`), raw ? `${raw.length} bytes` : 'stored copy not seen');
  check('encryption: no message text or file name left either browser readable', leaks.length === 0 && sentBytes > 0, leaks.join(', ') || `${(sentBytes / 1048576).toFixed(1)} MB of traffic checked`);
} catch (e) {
  check('run finished', false, e.message.split('\n')[0]);
  await a.screenshot({ path: join(dir, 'alice.png') }).catch(() => undefined);
  await b.screenshot({ path: join(dir, 'bob.png') }).catch(() => undefined);
  console.log('screenshots in', dir);
} finally {
  await remove(bob);
  await remove(alice);
  await browser.close();
}
for (const p of [alice, bob]) if (p.made) console.log(`left behind, server only: trialClaims/u_${p.uid || '(unknown)'} trialClaims/e_${sha(p.email)}`);
if (problems.length) console.log('browser errors:\n' + [...new Set(problems)].slice(0, 12).join('\n'));
process.exit(failed ? 1 : 0);
