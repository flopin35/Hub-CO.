// Live smoke test in a real browser: sign up, make a company, send a message,
// check the security headers did not block anything, then delete the account.
//   SITE=https://hub-co-blond.vercel.app node tests/live/smoke.mjs
// Uses the installed Chrome (or Edge with BROWSER=msedge).
import { chromium } from '@playwright/test';

const SITE = process.env.SITE ?? 'https://hub-co-blond.vercel.app';
const stamp = Date.now().toString(36);
const email = `hubco-smoke-${stamp}@example.com`;
const problems = [];

const browser = await chromium.launch({ channel: process.env.BROWSER ?? 'chrome', headless: true });
const page = await (await browser.newContext({ viewport: { width: 1280, height: 820 } })).newPage();
page.on('console', (m) => {
  const t = m.text();
  if (m.type() === 'error' || /Content Security Policy|Refused to/i.test(t)) problems.push(`${m.type()}: ${t.slice(0, 240)}`);
});
page.on('pageerror', (e) => problems.push(`pageerror: ${e.message.slice(0, 240)}`));

let created = false;
try {
  const res = await page.goto(SITE + '/');
  console.log('CSP header present:', !!res.headers()['content-security-policy']);
  await page.getByText('$15').first().waitFor({ timeout: 20000 });
  console.log('new prices on the landing page: yes');
  await page.goto(SITE + '/signup');
  await page.getByLabel('Your name').fill('Smoke Test');
  await page.getByLabel('Work email').fill(email);
  await page.getByLabel('Password', { exact: true }).fill(`Smoke-${stamp}-Pw!9`);
  await page.getByRole('checkbox').check();
  await page.getByRole('button', { name: 'Create account' }).click();
  created = true;
  await page.getByLabel('Company name').waitFor({ timeout: 45000 });
  await page.getByLabel('Company name').fill(`Smoke test ${stamp}`);
  await page.getByRole('button', { name: 'Create company' }).click();
  await page.waitForURL(/\/c\/general/, { timeout: 45000 });
  await page.waitForTimeout(1500);
  if (await page.getByRole('dialog').isVisible()) await page.keyboard.press('Escape');
  const box = page.getByRole('textbox', { name: 'Message #general' });
  await box.waitFor({ timeout: 45000 });
  await box.fill(`Smoke test message ${stamp}`);
  await box.press('Enter');
  await page.locator('.msg', { hasText: `Smoke test message ${stamp}` }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(2500);
  const pending = await page.locator('.msg.pending').count();
  console.log('message sent and saved:', pending === 0 ? 'yes' : 'still sending');
} catch (e) {
  problems.push(`step failed: ${e.message.split('\n')[0]}`);
  await page.screenshot({ path: 'smoke-failure.png' }).catch(() => undefined);
} finally {
  let uid = '';
  if (created) {
    uid = await page
      .evaluate(
        () =>
          new Promise((resolve) => {
            const r = indexedDB.open('firebaseLocalStorageDb');
            r.onsuccess = () => {
              const all = r.result.transaction('firebaseLocalStorage').objectStore('firebaseLocalStorage').getAll();
              all.onsuccess = () => resolve(all.result.find((x) => x.value?.uid)?.value.uid ?? '');
              all.onerror = () => resolve('');
            };
            r.onerror = () => resolve('');
          }),
      )
      .catch(() => '');
    try {
      const m = page.url().match(/\/app\/([^/?]+)/);
      if (m && m[1] !== 'new') await page.goto(`${SITE}/app/${m[1]}/settings/account`);
      else await page.goto(`${SITE}/app`);
      await page.getByRole('button', { name: /Delete my account/ }).click({ timeout: 30000 });
      await page.getByRole('dialog').getByRole('button', { name: 'Delete account' }).click();
      await page.waitForURL((u) => !u.pathname.startsWith('/app'), { timeout: 45000 });
      console.log('cleanup: test account and company deleted');
    } catch (e) {
      console.log(`cleanup FAILED, delete ${email} by hand: ${e.message.split('\n')[0]}`);
    }
  }
  await browser.close();
}
const { createHash } = await import('node:crypto');
if (created) console.log(`trial claims to delete:\ntrialClaims/u_${uid || '(unknown uid)'}\ntrialClaims/e_${createHash('sha256').update(email).digest('hex')}`);
console.log(problems.length ? `PROBLEMS:\n${problems.join('\n')}` : 'no console errors or blocked requests');
process.exit(problems.length ? 1 : 0);
