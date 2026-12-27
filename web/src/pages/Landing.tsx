import { useState } from 'react';
import { Link } from 'react-router-dom';
import { DEFAULT_VAT_RATE, PLANS, TRIAL_DAYS, VAT_LABEL, formatUsd, planBlurb, priceBreakdown } from '@shared/billing';
import { Logo } from '../components/Logo';
import { Icon } from '../components/Icon';
import { useSession } from '../state/session';
import { PLAY_URL } from '../lib/install';

const FAQ = [
  {
    q: 'Can Hub CO read our messages?',
    a: 'No. Messages and files are encrypted on your team’s devices before they are sent, with keys that only members of each conversation hold. Our servers store scrambled data they cannot open.',
  },
  {
    q: 'Can another company see our workspace?',
    a: 'No. Each company is a sealed space: there is no shared directory, no cross-company search, and our database rules refuse every request from someone who is not a member.',
  },
  {
    q: 'What happens when someone leaves?',
    a: 'An admin removes them and their access ends immediately. The keys for every channel they were in are replaced, so anything written afterwards is unreadable to them.',
  },
  {
    q: 'How does pricing work?',
    a: `One flat price for your whole company, however many people you invite: $15 a month, $78 for 6 months ($13 a month) or $144 a year ($12 a month), plus ${VAT_LABEL}. Every company starts with a ${TRIAL_DAYS}-day free trial, no card needed.`,
  },
  {
    q: 'How do we pay?',
    a: 'Through Paystack: a card that renews automatically, or a one-off payment by mobile money (MTN MoMo, Telecel Cash, AirtelTigo Money), bank transfer or card. Prices are shown in US dollars and charged in Ghana cedis at the day’s exchange rate; you see the exact cedi amount before you pay. Card plans renew automatically and you can turn renewal off at any time; one-off payments never renew.',
  },
  {
    q: 'Does it work on phones?',
    a: PLAY_URL
      ? 'Yes. Hub CO runs in any modern browser on PC and Mac, and is available as an Android app on Google Play. You can also add it to your home screen on iPhone. See the Download page for steps.'
      : 'Yes. Hub CO runs in any modern browser on PC and Mac, and you can install it from the browser on Android and iPhone. See the Download page for steps.',
  },
  {
    q: 'What if I forget my password?',
    a: 'Reset it by email. Because only you hold your key, a reset creates a new key, and your teammates’ devices automatically share your channels with it the next time they are online.',
  },
];

export default function Landing() {
  const { status } = useSession();
  const signedIn = status === 'ready' || status === 'needsUnlock';
  const [open, setOpen] = useState<number | null>(0);

  return (
    <div className="landing">
      <header className="l-nav">
        <div className="l-wrap l-nav-inner">
          <Link to="/" className="logo" aria-label="Hub CO home">
            <Logo />
          </Link>
          <nav aria-label="Main" className="l-links">
            <a href="#security">Security</a>
            <a href="#features">Features</a>
            <a href="#pricing">Pricing</a>
            <a href="#faq">FAQ</a>
            <Link to="/download">Download</Link>
          </nav>
          <div className="l-cta">
            {signedIn ? (
              <Link className="btn btn-primary" to="/app">
                Open Hub CO
              </Link>
            ) : (
              <>
                <Link className="btn btn-ghost" to="/signin">
                  Sign in
                </Link>
                <Link className="btn btn-primary" to="/signup">
                  Start free trial
                </Link>
              </>
            )}
          </div>
        </div>
      </header>

      <main id="main">
        <section className="l-hero">
          <div className="l-wrap l-hero-grid">
            <div>
              <p className="l-kicker">
                <Icon name="lock" size={14} /> End-to-end encrypted team chat
              </p>
              <h1>
                Talk freely.
                <br />
                <em>Nobody else</em> is listening.
              </h1>
              <p className="l-lede">
                Hub CO is a private chat space for your company. Add your people by role, talk in channels and direct messages, and share files, all encrypted so only your team can
                read them. Not us, and not the company next door.
              </p>
              <div className="l-hero-actions">
                <Link className="btn btn-primary btn-lg" to={signedIn ? '/app' : '/signup'}>
                  {signedIn ? 'Open Hub CO' : `Try it free for ${TRIAL_DAYS} days`}
                </Link>
                <a className="btn btn-lg" href="#security">
                  How we keep it private
                </a>
              </div>
              <p className="l-fine">No card needed for the trial. From $12 a month for the whole company, billed yearly.</p>
            </div>
            <HeroMock />
          </div>
        </section>

        <section className="l-strip" aria-label="At a glance">
          <div className="l-wrap l-strip-grid">
            <div>
              <strong>AES-256</strong>
              <span>encryption on every message and file</span>
            </div>
            <div>
              <strong>5 roles</strong>
              <span>from owner to guest, each with clear limits</span>
            </div>
            <div>
              <strong>1 price</strong>
              <span>for your whole company, any team size</span>
            </div>
            <div>
              <strong>PC &amp; phone</strong>
              <span>{PLAY_URL ? 'in the browser and on Google Play' : 'in the browser, or installed from it'}</span>
            </div>
          </div>
        </section>

        <section className="l-section" id="security">
          <div className="l-wrap">
            <div className="l-head">
              <p className="l-kicker">Security</p>
              <h2>Private by design, not by promise.</h2>
              <p>Most workplace chat tools can read everything you write. Hub CO is built so that we can’t, even if we wanted to.</p>
            </div>
            <ol className="l-steps">
              <li>
                <span className="n">1</span>
                <h3>Keys are made on your device</h3>
                <p>When you sign up, your phone or computer creates your personal encryption key. It is locked with your password before anything is stored.</p>
              </li>
              <li>
                <span className="n">2</span>
                <h3>Every conversation has its own lock</h3>
                <p>Each channel and direct message has a separate key, shared only with its members’ devices. A guest in one channel cannot open another.</p>
              </li>
              <li>
                <span className="n">3</span>
                <h3>Leavers are locked out</h3>
                <p>Remove someone and the keys they held are replaced automatically, so nothing written after they leave can be read by them.</p>
              </li>
            </ol>
          </div>
        </section>

        <section className="l-section alt" id="features">
          <div className="l-wrap">
            <div className="l-head">
              <p className="l-kicker">Features</p>
              <h2>Everything a team needs to talk. Nothing it doesn’t.</h2>
            </div>
            <div className="l-features">
              {[
                ['hash', 'Channels', 'Open channels for the whole company and private ones for teams, projects or management.'],
                ['message', 'Direct messages', 'One-to-one conversations with a safety number you can compare to rule out eavesdroppers.'],
                ['paperclip', 'Encrypted files', 'Share documents, photos and PDFs up to 25 MB. They are encrypted before upload.'],
                ['users', 'Roles that make sense', 'Owner, Admin, Manager, Member and Guest. Give contractors guest access to only what they need.'],
                ['link', 'Invite links', 'Invite by link, or lock an invite to one email address. Links expire after 7 days.'],
                ['bell', 'Quiet notifications', 'Phone and desktop alerts tell you who wrote, never what they wrote.'],
                ['smile', 'Reactions and mentions', 'React to messages and @mention teammates to get their attention.'],
                ['globe', 'Works offline', 'Read recent messages without signal. What you write is sent as soon as you are back online.'],
              ].map(([icon, title, text]) => (
                <div className="l-feature" key={title}>
                  <Icon name={icon as 'hash'} size={22} />
                  <h3>{title}</h3>
                  <p>{text}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="l-section" id="pricing">
          <div className="l-wrap">
            <div className="l-head">
              <p className="l-kicker">Pricing</p>
              <h2>One price for the whole company.</h2>
              <p>
                Invite as many people as you like. Every plan includes every feature. Start with a {TRIAL_DAYS}-day free trial.
              </p>
            </div>
            <div className="l-prices">
              {PLANS.map((p) => {
                const b = priceBreakdown(p, DEFAULT_VAT_RATE);
                return (
                  <div className={`l-price ${p.id === 'annual' ? 'best' : ''}`} key={p.id}>
                    {p.id === 'annual' && <span className="badge">Best value</span>}
                    <h3>{p.name}</h3>
                    <div className="amt">
                      ${p.priceUsd}
                      <small>{p.months === 1 ? '/month' : p.months === 6 ? '/6 months' : '/year'}</small>
                    </div>
                    <div className="vat">
                      plus {VAT_LABEL}: {formatUsd(b.total)} in total
                    </div>
                    <p>{planBlurb(p)}</p>
                    <Link className={`btn btn-block ${p.id === 'annual' ? 'btn-primary' : ''}`} to={signedIn ? '/app' : '/signup'}>
                      Start free trial
                    </Link>
                  </div>
                );
              })}
            </div>
            <p className="l-fine" style={{ textAlign: 'center', marginTop: 18 }}>
              Prices in US dollars. {VAT_LABEL} ({Math.round(DEFAULT_VAT_RATE * 100)}%) is added at checkout. Charged in Ghana cedis at the day’s exchange rate, by card or mobile money through Paystack.
            </p>
          </div>
        </section>

        <section className="l-section alt" id="faq">
          <div className="l-wrap l-faq-wrap">
            <div className="l-head" style={{ textAlign: 'left', margin: 0 }}>
              <p className="l-kicker">Questions</p>
              <h2>Good questions to ask before you trust a chat app.</h2>
            </div>
            <div className="l-faq">
              {FAQ.map((f, i) => (
                <div key={i} className="l-q">
                  <h3>
                    <button aria-expanded={open === i} aria-controls={`faq-${i}`} onClick={() => setOpen(open === i ? null : i)}>
                      <span>{f.q}</span>
                      <Icon name="down" size={18} />
                    </button>
                  </h3>
                  <div id={`faq-${i}`} hidden={open !== i}>
                    <p>{f.a}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section className="l-final">
          <div className="l-wrap">
            <h2>Give your team a place to talk that stays inside the company.</h2>
            <Link className="btn btn-lg btn-light" to={signedIn ? '/app' : '/signup'}>
              {signedIn ? 'Open Hub CO' : 'Start your free trial'}
            </Link>
          </div>
        </section>
      </main>

      <footer className="l-foot">
        <div className="l-wrap l-foot-inner">
          <Logo size={24} />
          <nav aria-label="Legal">
            <Link to="/download">Download</Link>
            <Link to="/privacy">Privacy</Link>
            <Link to="/terms">Terms</Link>
            <Link to="/delete-account">Delete your account</Link>
          </nav>
          <small>© {new Date().getFullYear()} Hub CO</small>
        </div>
      </footer>
    </div>
  );
}

function HeroMock() {
  return (
    <div className="l-mock" aria-hidden="true">
      <div className="l-mock-side">
        <div className="l-mock-co">
          <span className="company-tile" style={{ width: 26, height: 26, fontSize: 13 }}>
            A
          </span>
          Atlantic Freight
        </div>
        <div className="l-mock-h">Channels</div>
        <div className="l-mock-i active"># operations</div>
        <div className="l-mock-i"># general</div>
        <div className="l-mock-i">
          <Icon name="lock" size={12} /> management
        </div>
        <div className="l-mock-h">Direct messages</div>
        <div className="l-mock-i">
          <i style={{ background: '#0d6b56' }} /> Ama Mensah
        </div>
        <div className="l-mock-i">
          <i style={{ background: '#b24f1f' }} /> Kofi Boateng
        </div>
      </div>
      <div className="l-mock-main">
        <div className="l-mock-top">
          <strong># operations</strong>
          <span className="lock-chip" style={{ cursor: 'default' }}>
            <Icon name="lock" /> Encrypted
          </span>
        </div>
        <div className="l-mock-msgs">
          <div className="l-mock-m">
            <i style={{ background: '#0d6b56' }}>AM</i>
            <div>
              <b>
                Ama Mensah <span>9:02</span>
              </b>
              <p>Vessel cleared customs at Tema. Unloading starts at 11.</p>
            </div>
          </div>
          <div className="l-mock-m">
            <i style={{ background: '#3d5a80' }}>YO</i>
            <div>
              <b>
                Yaw Owusu <span>9:05</span>
              </b>
              <p>Great. Sharing the revised manifest here.</p>
              <div className="l-mock-file">
                <span>PDF</span> manifest-rev3.pdf
              </div>
            </div>
          </div>
          <div className="l-mock-m">
            <i style={{ background: '#b24f1f' }}>KB</i>
            <div>
              <b>
                Kofi Boateng <span>9:07</span>
              </b>
              <p>Thanks both 👍 I’ll let the client know.</p>
              <div className="reactions" style={{ marginTop: 4 }}>
                <span className="reaction mine">✅ 2</span>
              </div>
            </div>
          </div>
        </div>
        <div className="l-mock-compose">Message #operations</div>
      </div>
    </div>
  );
}
