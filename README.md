# Hub CO

Private, end-to-end encrypted team chat for companies. Owners sign their company up,
invite people by role, and talk in channels and direct messages that only members can read.
Runs in any browser on PC and phone, installs as an app (PWA), and ships to Google Play
as a Trusted Web Activity.

## What's inside

| Folder | What it is |
| --- | --- |
| `web/` | React + Vite app (landing page, sign in, workspace, settings, billing) |
| `functions/` | Firebase Cloud Functions: companies, invites, roles, Paystack billing, push |
| `shared/` | Roles, permissions, plans and VAT maths used by both sides |
| `firestore.rules`, `storage.rules` | Company isolation and per-channel access |
| `tests/` | Security rules tests and crypto/pricing unit tests |
| `android/` | Bubblewrap config for the Google Play build |

### Roles

Owner, Admin, Manager, Member, Guest. Owners handle billing and can delete the company.
Admins manage people and settings. Managers invite people and create public channels.
Members chat and create private channels. Guests only see channels and DMs they're added to.

### Privacy model

- Every user has an ECDH P-256 key pair made on their device. The private key is backed up
  only in a form wrapped by their password (PBKDF2, 600k rounds), so the server never sees it.
- Every channel has its own AES-256-GCM key, wrapped separately for each member. Messages
  and files are encrypted on the device before upload.
- When someone leaves a channel or the company, the channel key is rotated.
- Push notifications carry no message content.
- Firestore rules keep each company's data visible only to its members.

Trade-off: if someone forgets their password, a reset gives them a new key and they lose
access to older messages until a teammate's device re-shares channel keys (this happens
automatically when a teammate is online).

### Plans

$15 / month, $78 / 6 months, $144 / year, plus VAT. 7 day free trial, 3 day grace period
after a failed payment. VAT defaults to Ghana's combined 20% (VAT 15%, NHIL 2.5%, GETFund 2.5%)
and is set with `VAT_RATE` (server) and `VITE_VAT_RATE` (web).

## Run it locally

Needs Node 22 and Java 25+ (for the Firebase emulators).

```bash
npm --prefix web install
npm --prefix functions install
npm --prefix tests install

# terminal 1: emulators (Paystack is mocked when PAYSTACK_MOCK=true in functions/.env.local)
npm --prefix functions run build
npx --prefix tests firebase emulators:start --only auth,firestore,storage,functions --project demo-hubco

# terminal 2
npm --prefix web run dev   # http://localhost:5173
```

With the emulators running, test the rules and encryption with `npx --prefix tests vitest run --root tests`.

With the web app running too, `node tests/e2e/features.mjs` checks channels, file sharing and encryption
with two real browser users, and looks at what the server stored (first time: `npx --prefix tests playwright install chromium`).
`node tests/e2e/flows.mjs` does the same for roles, private channels, removal, password change and reset.

## Go live

1. **Firebase project.** Create one (Blaze plan, needed for Functions and Secret Manager).
   Turn on Authentication (Email/Password), Firestore, Storage and Cloud Messaging.
   Put the project id in `.firebaserc`.
2. **Web config.** Copy `web/.env.example` to `web/.env.production.local` and fill it in.
   Set `VITE_SUPPORT_EMAIL` and `VITE_LEGAL_NAME` so the legal pages show your details.
3. **Server config.** Copy `functions/.env.example` to `functions/.env.<project-id>`.
   Prices are shown in USD and charged in Ghana cedis (`BILLING_CURRENCY=GHS`, the default).
   The conversion uses the day's market rate (from open.er-api.com, cached 12 hours). To pin a
   rate instead, set `USD_EXCHANGE_RATE`, e.g. `12.5`. Each subscriber keeps renewing at the
   cedi amount they signed up for.
4. **Paystack secret.** Generate a fresh secret key in the Paystack dashboard and store it
   only in Secret Manager:
   ```bash
   firebase functions:secrets:set PAYSTACK_SECRET_KEY
   ```
   Never commit it or paste it anywhere else.
5. **Deploy.**
   ```bash
   npm --prefix web run build
   firebase deploy
   ```
6. **Paystack webhook.** In Paystack > Settings > API Keys & Webhooks, set the webhook URL to
   `https://<your-domain>/api/paystack-webhook`.
7. **Domain.** Connect your domain in Firebase Hosting and add it to Authentication >
   Settings > Authorized domains.
8. **Let the site download files.** Browsers block file downloads until the storage bucket
   allows your site's address. Put every address you use in `storage-cors.json`, then run:
   `gcloud storage buckets update gs://<storage-bucket> --cors-file=storage-cors.json`
9. **Check the live site.** `node tests/live/features.mjs` signs up two throwaway accounts, tests
   channels, messages and files up to 25 MB, then deletes them.

## Security switches (Firebase console)

Two optional protections need a click in the Firebase console.

**Two-step login (authenticator apps).**
1. Authentication, Settings: upgrade to "Firebase Authentication with Identity Platform" (free up to 50,000 monthly users).
2. Turn on TOTP: `gcloud identity-platform` is not needed, run this once from a signed-in terminal:
   `curl -X PATCH "https://identitytoolkit.googleapis.com/admin/v2/projects/PROJECT_ID/config?updateMask=mfa" -H "Authorization: Bearer $(gcloud auth print-access-token)" -H "Content-Type: application/json" -H "X-Goog-User-Project: PROJECT_ID" -d '{"mfa":{"providerConfigs":[{"state":"ENABLED","totpProviderConfig":{"adjacentIntervals":1}}]}}'`
3. Optional: Authentication, Settings, Password policy: require 10 characters.

**App Check (only the real site can use the backend).**
1. App Check, Apps, the web app: register with reCAPTCHA Enterprise and copy the site key. Add `hub-co-blond.vercel.app` (and any custom domain) to the key.
2. Set `VITE_RECAPTCHA_SITE_KEY` in Vercel and redeploy the site.
3. After a day of normal traffic, check App Check's metrics show verified requests, then: set `ENFORCE_APP_CHECK=true` in `functions/.env.PROJECT_ID` and redeploy functions, and click Enforce for Cloud Firestore and Cloud Storage in App Check, APIs.

## Download page

`/download` shows install steps for Windows, Mac, Android and iPhone, and an Install button
in Chrome and Edge. The account menu inside the app also has "Install the app".
Optional web settings: `VITE_PLAY_STORE_URL` (Google Play listing, shows a Play button) and
`VITE_ANDROID_APK_URL` (a direct APK download link).

## Google Play

The Play build is the same web app in a Trusted Web Activity. Google Play requires its own
billing for digital subscriptions bought inside Android apps, so the Play build hides every
purchase screen; companies subscribe on the website and members just sign in on Android.

1. Install Bubblewrap: `npm i -g @bubblewrap/cli`.
2. Replace `REPLACE_WITH_YOUR_DOMAIN` in `android/twa-manifest.json`.
3. `cd android && bubblewrap init --manifest=https://<your-domain>/manifest.webmanifest`
   (accept the values from `twa-manifest.json`), then `bubblewrap build`.
4. Upload the `.aab` to Play Console. Copy the **App signing key SHA-256** from
   Play Console > Setup > App integrity into `web/public/.well-known/assetlinks.json`,
   then rebuild and redeploy the web app. Without this the app shows a browser bar.
5. Store listing checklist:
   - Privacy policy URL: `https://<your-domain>/privacy`
   - Account deletion URL: `https://<your-domain>/delete-account` (deletion also works in-app)
   - Data safety: collects name, email, messages and files (encrypted in transit and
     end-to-end; messages and files can't be read by the developer); no data sold or shared;
     users can request deletion.
   - Target API level 36 (set in `twa-manifest.json`), as Play requires from Aug 31 2026.
   - App access for review: give reviewers a test company login.
