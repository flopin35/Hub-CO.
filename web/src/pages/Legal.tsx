import { useEffect } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { TRIAL_DAYS, VAT_LABEL } from '@shared/billing';

const SUPPORT = (import.meta.env.VITE_SUPPORT_EMAIL as string | undefined) || 'flopindipping@gmail.com';
const OPERATOR = (import.meta.env.VITE_LEGAL_NAME as string | undefined) || 'Hub CO';
const UPDATED = '17 December 2026';

export default function Legal({ page }: { page: 'privacy' | 'terms' | 'delete' }) {
  useEffect(() => {
    document.title = `${page === 'privacy' ? 'Privacy Policy' : page === 'terms' ? 'Terms of Service' : 'Delete your account'} · Hub CO`;
    window.scrollTo(0, 0);
  }, [page]);
  return (
    <div className="landing">
      <main className="legal" id="main">
        <Link to="/" className="logo" aria-label="Hub CO home">
          <Logo />
        </Link>
        {page === 'privacy' && <Privacy />}
        {page === 'terms' && <Terms />}
        {page === 'delete' && <DeleteInfo />}
        <p style={{ marginTop: 40 }}>
          <Link to="/privacy">Privacy</Link> · <Link to="/terms">Terms</Link> · <Link to="/delete-account">Delete your account</Link>
        </p>
      </main>
    </div>
  );
}

function Privacy() {
  return (
    <>
      <h1>Privacy Policy</h1>
      <p>Last updated {UPDATED}</p>
      <p>
        Hub CO is a team chat service operated by {OPERATOR}. This policy explains what we collect, why, and the choices you have. The short version: we cannot read your messages or
        files, and we only keep what we need to run the service.
      </p>

      <h2>What we cannot see</h2>
      <p>
        Message text, file contents and file names are encrypted on your device with end-to-end encryption before they reach our servers. We store only the
        encrypted form and do not hold the keys needed to read it.
      </p>

      <h2>What we collect</h2>
      <ul>
        <li>
          <strong>Account details:</strong> your name, email address, and a hashed password managed by Google Firebase Authentication.
        </li>
        <li>
          <strong>Encryption keys:</strong> your public key, and your private key locked with a key derived from your password. We cannot unlock it.
        </li>
        <li>
          <strong>Workspace data:</strong> company names, member lists and roles, channel names and topics, who is in which channel, and when messages were sent. We need these to
          deliver messages to the right people.
        </li>
        <li>
          <strong>Activity:</strong> when you were last active, so teammates can see who is online.
        </li>
        <li>
          <strong>Device tokens:</strong> if you turn on notifications, a token that lets us send alerts to your device. Alerts contain the sender’s name and the channel, never message
          text.
        </li>
        <li>
          <strong>Billing:</strong> the company owner’s email, plan and payment status. Card and mobile money details are handled by Paystack and never reach us.
        </li>
      </ul>

      <h2>How we use it</h2>
      <p>
        Only to provide and secure the service: signing you in, delivering messages, enforcing roles, sending notifications you asked for, processing payments, and preventing abuse.
        We do not sell personal data, show ads, or use your data to train models.
      </p>

      <h2>Who we share it with</h2>
      <ul>
        <li>Google Cloud and Firebase, which host our servers and database.</li>
        <li>Paystack, which processes payments.</li>
        <li>Authorities, only where the law requires it. Even then, we can only hand over encrypted data we cannot read.</li>
      </ul>
      <p>Your workspace is never visible to other companies using Hub CO.</p>

      <h2>Retention and deletion</h2>
      <p>
        We keep your data while your account exists. You can delete your account at any time in the app under Settings, then Account, or by following the steps on our{' '}
        <Link to="/delete-account">account deletion page</Link>. Deleting an account removes your profile, keys, device tokens and memberships right away. If you are the only member
        of a company, that company and all of its messages and files are deleted too. Encrypted messages you sent to others remain in their conversations, labelled as from a former
        member, until the company deletes them. Backups are overwritten within 30 days.
      </p>

      <h2>Security</h2>
      <p>
        Data is encrypted in transit (TLS) and at rest, and message content is additionally end-to-end encrypted with AES-256-GCM. Access is limited by role-based security rules.
      </p>

      <h2>Children</h2>
      <p>Hub CO is a workplace tool and is not intended for anyone under 16.</p>

      <h2>Your rights</h2>
      <p>
        You can access, correct, export or delete your personal data. Contact us at <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a>. If you are in Ghana, you may also contact the Data
        Protection Commission.
      </p>
    </>
  );
}

function Terms() {
  return (
    <>
      <h1>Terms of Service</h1>
      <p>Last updated {UPDATED}</p>
      <p>These terms are an agreement between you and {OPERATOR} for the use of Hub CO.</p>

      <h2>Accounts and companies</h2>
      <p>
        You must give accurate details and keep your password safe. Your password also protects your encryption key: if you forget it, older messages become readable again only after
        a teammate’s device re-shares channel keys with you. The person who creates a company is its owner and is responsible for who they invite and what roles they give.
      </p>

      <h2>Subscriptions</h2>
      <ul>
        <li>Every new company gets a {TRIAL_DAYS}-day free trial. No payment details are needed for the trial.</li>
        <li>
          Plans cost US$24 per month, US$150 per 6 months, or US$300 per year, per company, plus {VAT_LABEL} at the rate in force. Payments are charged in Ghana cedis through Paystack, converted at the
          exchange rate on the day you subscribe; the exact cedi amount is shown before you pay, and renewals charge that same cedi amount.
        </li>
        <li>Plans renew automatically until the owner turns renewal off. Access continues until the end of the period already paid for.</li>
        <li>If a plan ends, members can still read existing messages but cannot send new ones until the plan is renewed.</li>
        <li>Except where the law says otherwise, payments are not refundable for partly used periods.</li>
      </ul>

      <h2>Acceptable use</h2>
      <p>
        Do not use Hub CO to break the law, harass people, distribute malware, or infringe others’ rights. Because we cannot read content, the company owner and admins are responsible
        for moderating their own workspace. We may suspend accounts that are reported and confirmed to be abusing the service.
      </p>

      <h2>Your content</h2>
      <p>You own what you post. You give us permission only to store and transmit it, in encrypted form, so the service works.</p>

      <h2>Availability</h2>
      <p>We work to keep Hub CO available and secure but cannot promise it will be uninterrupted. To the extent the law allows, our liability is limited to the fees paid in the 12 months before a claim.</p>

      <h2>Ending the agreement</h2>
      <p>You can delete your account or company at any time. We may end the service for a company that breaches these terms, after notice where reasonable.</p>

      <h2>Contact</h2>
      <p>
        Questions: <a href={`mailto:${SUPPORT}`}>{SUPPORT}</a>.
      </p>
    </>
  );
}

function DeleteInfo() {
  return (
    <>
      <h1>Delete your Hub CO account</h1>
      <p>You can delete your account and its data at any time.</p>
      <h2>In the app</h2>
      <ol>
        <li>Open Hub CO and sign in.</li>
        <li>Go to Settings, then Account.</li>
        <li>Choose Delete my account and confirm.</li>
      </ol>
      <p>If you own a company with other members, hand over ownership under Settings, then Members first, or delete the company under Settings, then Company.</p>
      <h2>Without the app</h2>
      <p>
        Email <a href={`mailto:${SUPPORT}?subject=Delete%20my%20Hub%20CO%20account`}>{SUPPORT}</a> from the address you signed up with and ask us to delete your account. We will confirm
        and complete the deletion within 30 days.
      </p>
      <h2>What gets deleted</h2>
      <ul>
        <li>Your profile, email, encryption keys and device tokens, immediately.</li>
        <li>Your membership of every company.</li>
        <li>Any company where you were the only member, with all of its messages and files.</li>
      </ul>
      <p>Encrypted messages you sent to others stay in those conversations, shown as from a former member. Backups are overwritten within 30 days.</p>
    </>
  );
}
