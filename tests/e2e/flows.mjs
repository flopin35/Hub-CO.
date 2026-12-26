// Everyday flows with three people (owner, member, guest) against the local emulators:
// message editing, roles, private channels, removal, password change, password reset, phone size.
//   SITE=http://localhost:5173 node tests/e2e/flows.mjs
import { chromium, devices } from '@playwright/test';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const SITE = process.env.SITE ?? 'http://localhost:5173';
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(SITE)) throw new Error('Run this against the local emulators only.');
const stamp = Date.now().toString(36);
const dir = mkdtempSync(join(tmpdir(), 'hubco-flows-'));
const pw = `Pw-${stamp}-long!9`;
const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
const errors = [];
let failed = 0;
let current;
async function step(name, fn) {
  const t = Date.now();
  try {
    await fn();
    console.log(`PASS  ${name} (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  } catch (e) {
    failed++;
    console.log(`FAIL  ${name}: ${e.message.split('\n').slice(0, 2).join(' ')}`);
    await current?.screenshot({ path: join(dir, `${failed}.png`) }).catch(() => undefined);
  }
}
const expect = (ok, why) => {
  if (!ok) throw new Error(why);
};
async function open(name, opts = { viewport: { width: 1280, height: 820 } }) {
  const page = await (await browser.newContext(opts)).newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', (e) => errors.push(`${name}: ${e.message.slice(0, 200)}`));
  return page;
}
const emailOf = (n) => `${n.toLowerCase()}-${stamp}@example.com`;
async function signUp(name) {
  const p = await open(name);
  await p.goto(`${SITE}/signup`);
  await p.getByLabel('Your name').fill(name);
  await p.getByLabel('Work email').fill(emailOf(name));
  await p.getByLabel('Password', { exact: true }).fill(pw);
  await p.getByRole('checkbox').check();
  await p.getByRole('button', { name: 'Create account' }).click();
  await p.getByLabel('Company name').waitFor();
  return p;
}
async function signIn(p, name, password) {
  await p.goto(`${SITE}/signin`);
  await p.getByLabel(/email/i).first().fill(emailOf(name));
  await p.getByLabel('Password', { exact: true }).fill(password);
  await p.getByRole('button', { name: /^(Sign|Log) in$/ }).click();
}
const box = (p, ch) => p.getByRole('textbox', { name: ch.startsWith('@') ? /^Message/ : `Message #${ch}` });
async function say(p, ch, text) {
  await box(p, ch).fill(text);
  await box(p, ch).press('Enter');
}
const msg = (p, text) => p.locator('.msg', { hasText: text });
const chId = (p) => p.url().match(/\/c\/([^/?#]+)/)[1];

const [a, b, g] = await Promise.all(['Alice', 'Bob', 'Gina'].map(signUp));
let cid = '';
async function invite(role) {
  await a.goto(`${SITE}/app/${cid}/settings/members`);
  await a.getByRole('button', { name: 'Invite people' }).first().click();
  await a.getByRole('dialog').getByRole('radio', { name: new RegExp(`^${role}`) }).check({ force: true });
  await a.getByRole('button', { name: 'Create invite link' }).click();
  const link = await a.getByLabel('Invite link').inputValue();
  await a.getByRole('button', { name: 'Done' }).click();
  return link;
}
let priv = '';
current = a;
await step('set up: company, a member and a guest', async () => {
  await a.getByLabel('Company name').fill(`Flows ${stamp}`);
  await a.getByRole('button', { name: 'Create company' }).click();
  await a.waitForURL(/\/c\/general/);
  cid = a.url().match(/\/app\/([^/]+)\//)[1];
  await box(a, 'general').waitFor();
  await a.waitForTimeout(500);
  if (await a.getByRole('dialog').isVisible()) await a.keyboard.press('Escape');
  for (const [p, role] of [[b, 'Member'], [g, 'Guest']]) {
    current = p;
    await p.goto(await invite(role));
    await p.getByRole('button', { name: /^Join / }).click();
    await p.waitForURL(new RegExp(`/app/${cid}`));
  }
  await a.goto(`${SITE}/app/${cid}/c/general`);
  await box(b, 'general').waitFor();
});
current = b;
await step('messages: edit, react and delete show up for the other person', async () => {
  await say(a, 'general', 'first draft');
  await msg(b, 'first draft').waitFor();
  await msg(a, 'first draft').hover();
  await msg(a, 'first draft').getByRole('button', { name: 'Edit message' }).click();
  const ed = a.locator('textarea').first();
  await ed.fill('final version');
  await ed.press('Enter');
  await msg(b, 'final version').getByText('(edited)').waitFor();
  await msg(b, 'final version').hover();
  await msg(b, 'final version').getByRole('button', { name: /^React with/ }).first().click();
  await msg(a, 'final version').locator('.reaction').waitFor();
  await msg(a, 'final version').hover();
  await msg(a, 'final version').getByRole('button', { name: 'Delete message' }).click();
  await a.getByRole('dialog').getByRole('button', { name: 'Delete', exact: true }).click();
  await b.getByText('This message was deleted.').waitFor();
});
await step('roles: a member cannot delete someone else’s message or invite people', async () => {
  await say(a, 'general', 'owner note');
  await msg(b, 'owner note').hover();
  expect(!(await msg(b, 'owner note').getByRole('button', { name: 'Delete message' }).count()), 'member sees a delete button');
  expect(!(await b.getByRole('button', { name: 'Invite people' }).count()), 'member sees an invite button');
});
current = a;
await step('private channel: only the people added can see it', async () => {
  await a.getByRole('button', { name: 'Add a channel' }).click();
  await a.getByRole('menuitem', { name: 'Create a channel' }).click();
  await a.getByLabel('Name', { exact: true }).fill('board');
  await a.getByRole('radio', { name: /Private/ }).check({ force: true });
  await a.getByRole('dialog').getByRole('checkbox', { name: /Bob/ }).check();
  await a.getByRole('button', { name: 'Create channel' }).click();
  await box(a, 'board').waitFor();
  priv = chId(a);
  await say(a, 'board', 'before removal');
  await b.goto(`${SITE}/app/${cid}/c/${priv}`);
  await msg(b, 'before removal').waitFor();
  await g.goto(`${SITE}/app/${cid}/c/${priv}`);
  await g.waitForTimeout(1500);
  expect(!(await g.getByText('before removal').count()) && !(await g.getByText('board').count()), 'guest sees the private channel');
});
await step('private channel: someone removed loses access and the key changes', async () => {
  if (!(await a.locator('.panel').isVisible())) await a.getByRole('button', { name: /End-to-end encrypted/ }).click();
  await a.getByRole('button', { name: 'Remove Bob from channel' }).click();
  await a.getByRole('dialog').getByRole('button', { name: /Remove/ }).click();
  await a.getByText(/key has been rotated 1 time/).waitFor();
  await say(a, 'board', 'after removal');
  await msg(a, 'after removal').waitFor();
  await b.reload();
  await b.waitForTimeout(1500);
  expect(!(await b.getByText('after removal').count()) && !(await b.getByText('before removal').count()), 'removed person still reads the channel');
});
await step('direct message: guest and owner', async () => {
  await a.getByRole('button', { name: 'New direct message' }).click();
  await a.getByRole('dialog').getByRole('button', { name: /Gina/ }).click();
  await a.waitForURL(/\/c\/dm_/);
  await say(a, '@', 'hello guest');
  current = g;
  await g.goto(a.url());
  await msg(g, 'hello guest').waitFor();
});
current = b;
await step('password change: works, and a new device opens old messages', async () => {
  await b.goto(`${SITE}/app/${cid}/settings/security`);
  await b.getByLabel('Current password', { exact: true }).fill(pw);
  await b.getByLabel('New password', { exact: true }).fill(`${pw}-new`);
  await b.getByRole('button', { name: 'Change password' }).click();
  await b.getByText(/Password changed/).waitFor();
  const b2 = await open('Bob phone', devices['Pixel 7']);
  current = b2;
  await signIn(b2, 'Bob', `${pw}-new`);
  await b2.waitForURL(new RegExp(`/app/${cid}`));
  await b2.goto(`${SITE}/app/${cid}/c/general`);
  await msg(b2, 'owner note').waitFor();
  await say(b2, 'general', 'sent from a phone').catch(async () => undefined);
  if (!(await msg(b2, 'sent from a phone').count())) await b2.getByRole('button', { name: /^Send/ }).click();
  await a.goto(`${SITE}/app/${cid}/c/general`);
  await msg(a, 'sent from a phone').waitFor();
  const wide = await b2.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide <= 0, `phone page scrolls sideways by ${wide}px`);
  await b2.context().close();
});
await step('password reset: a new key gets old messages back from a teammate', async () => {
  await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=demo-key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ requestType: 'PASSWORD_RESET', email: emailOf('Bob') }) });
  const { oobCodes } = await (await fetch('http://127.0.0.1:9099/emulator/v1/projects/demo-hubco/oobCodes')).json();
  const code = oobCodes.filter((o) => o.email === emailOf('Bob') && o.requestType === 'PASSWORD_RESET').pop().oobCode;
  await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:resetPassword?key=demo-key', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ oobCode: code, newPassword: `${pw}-reset` }) });
  const b3 = await open('Bob after reset');
  current = b3;
  await signIn(b3, 'Bob', `${pw}-reset`);
  await b3.getByRole('button', { name: 'Unlock' }).waitFor();
  await b3.getByLabel('Password', { exact: true }).fill(`${pw}-reset`);
  await b3.getByRole('button', { name: 'Unlock' }).click();
  await b3.getByRole('button', { name: 'Create a new key' }).click();
  await b3.getByRole('dialog').getByRole('button', { name: 'Create new key' }).click();
  await b3.waitForURL(new RegExp(`/app/${cid}`));
  await b3.goto(`${SITE}/app/${cid}/c/general`);
  await msg(b3, 'owner note').waitFor({ timeout: 20000 });
  await b3.context().close();
});
current = a;
await step('removal: someone removed from the company is locked out at once', async () => {
  await a.goto(`${SITE}/app/${cid}/settings/members`);
  await a.getByRole('button', { name: 'Remove Gina from the company' }).click();
  await a.getByRole('dialog').getByRole('button', { name: /Remove/ }).click();
  await a.getByRole('button', { name: 'Remove Gina from the company' }).waitFor({ state: 'detached' });
  await g.waitForTimeout(1500);
  await g.reload();
  await g.waitForTimeout(1500);
  expect(!(await g.getByText('hello guest').count()), 'removed guest still reads messages');
});
console.log(errors.length ? `page errors:\n${[...new Set(errors)].join('\n')}` : 'no page errors');
if (failed) console.log('screenshots in', dir);
await browser.close();
process.exit(failed ? 1 : 0);
