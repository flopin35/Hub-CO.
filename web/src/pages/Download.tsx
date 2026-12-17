import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Logo } from '../components/Logo';
import { Icon } from '../components/Icon';
import { useSession } from '../state/session';
import { APK_URL, PLAY_URL, detectDevice, useInstall, type Device } from '../lib/install';

const DEVICE_NAME: Record<Device, string> = {
  windows: 'Windows',
  mac: 'Mac',
  linux: 'your computer',
  android: 'Android',
  ios: 'iPhone',
  other: 'this device',
};

const cardFor = (d: Device) => (d === 'ios' ? 'dl-ios' : d === 'android' ? 'dl-android' : 'dl-desktop');

function showSteps(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
  el.focus({ preventScroll: true });
  el.classList.remove('flash');
  void el.offsetWidth;
  el.classList.add('flash');
}

export default function Download() {
  const { status } = useSession();
  const signedIn = status === 'ready' || status === 'needsUnlock';
  const device = detectDevice();
  const { canPrompt, installed, install } = useInstall();
  const [declined, setDeclined] = useState(false);

  const onInstall = async () => {
    const ok = await install();
    if (!ok) setDeclined(true);
  };

  return (
    <div className="landing">
      <header className="l-nav">
        <div className="l-wrap l-nav-inner">
          <Link to="/" className="logo" aria-label="Hub CO home">
            <Logo />
          </Link>
          <nav aria-label="Main" className="l-links">
            <a href="/#security">Security</a>
            <a href="/#pricing">Pricing</a>
            <Link to="/download" aria-current="page">
              Download
            </Link>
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
        <section className="dl-hero">
          <div className="l-wrap">
            <p className="l-kicker">Download</p>
            <h1>Hub CO on every device your team uses</h1>
            <p className="dl-lead">
              One account on your PC, laptop and phone. Each device keeps its own encryption keys, so messages are only
              ever readable on devices you’ve signed in to.
            </p>

            <div className="dl-primary">
              {installed ? (
                <>
                  <Link className="btn btn-primary btn-lg" to="/app">
                    <Icon name="check" /> Installed. Open Hub CO
                  </Link>
                  <p className="dl-hint">Hub CO is already installed on this {DEVICE_NAME[device] === 'this device' ? 'device' : DEVICE_NAME[device]}.</p>
                </>
              ) : canPrompt ? (
                <>
                  <button className="btn btn-primary btn-lg" onClick={onInstall}>
                    <Icon name="download" /> Install Hub CO for {DEVICE_NAME[device]}
                  </button>
                  <p className="dl-hint">
                    {declined ? 'Install was cancelled. You can try again any time.' : 'Free to install. It updates itself.'}
                  </p>
                </>
              ) : device === 'android' && PLAY_URL ? (
                <>
                  <a className="btn btn-primary btn-lg" href={PLAY_URL} rel="noopener">
                    <Icon name="download" /> Get it on Google Play
                  </a>
                  <p className="dl-hint">Free on Google Play.</p>
                </>
              ) : (
                <>
                  <button className="btn btn-primary btn-lg" onClick={() => showSteps(cardFor(device))}>
                    <Icon name="download" /> {device === 'ios' ? 'Add Hub CO to your iPhone' : `Install Hub CO for ${DEVICE_NAME[device]}`}
                  </button>
                  <p className="dl-hint">Free. Takes about 10 seconds.</p>
                </>
              )}
            </div>
          </div>
        </section>

        <section className="l-section alt" aria-labelledby="dl-devices">
          <div className="l-wrap">
            <h2 id="dl-devices" className="sr-only">
              Install steps for each device
            </h2>
            <div className="dl-grid">
              <article id="dl-desktop" tabIndex={-1} className={`dl-card ${device === 'windows' || device === 'mac' || device === 'linux' ? 'is-here' : ''}`}>
                <span className="dl-icon">
                  <Icon name="monitor" />
                </span>
                <h3>Windows and Mac</h3>
                <p>Installs as a desktop app with its own window, taskbar icon and notifications.</p>
                <ol>
                  <li>Open this page in Chrome or Microsoft Edge.</li>
                  <li>
                    Click <b>Install</b> above, or the install icon at the right of the address bar.
                  </li>
                  <li>Hub CO opens in its own window. Pin it to your taskbar or dock.</li>
                </ol>
                {canPrompt && (device === 'windows' || device === 'mac' || device === 'linux') && (
                  <button className="btn" onClick={onInstall}>
                    <Icon name="download" /> Install now
                  </button>
                )}
              </article>

              <article id="dl-android" tabIndex={-1} className={`dl-card ${device === 'android' ? 'is-here' : ''}`}>
                <span className="dl-icon">
                  <Icon name="phone" />
                </span>
                <h3>Android</h3>
                <p>Get it from Google Play, or install straight from Chrome.</p>
                <ol>
                  {PLAY_URL ? (
                    <li>Tap Get it on Google Play below and install.</li>
                  ) : (
                    <li>Open this page in Chrome on your phone.</li>
                  )}
                  <li>
                    {PLAY_URL ? 'Or, in Chrome, tap the menu ⋮ then ' : 'Tap the menu ⋮ then '}
                    <b>Install app</b>.
                  </li>
                  <li>Open Hub CO from your home screen and sign in.</li>
                </ol>
                <div className="dl-actions">
                  {PLAY_URL && (
                    <a className="btn" href={PLAY_URL} rel="noopener">
                      Google Play
                    </a>
                  )}
                  {APK_URL && (
                    <a className="btn btn-ghost" href={APK_URL} download>
                      <Icon name="download" /> Download APK
                    </a>
                  )}
                  {canPrompt && device === 'android' && (
                    <button className="btn" onClick={onInstall}>
                      <Icon name="download" /> Install now
                    </button>
                  )}
                </div>
              </article>

              <article id="dl-ios" tabIndex={-1} className={`dl-card ${device === 'ios' ? 'is-here' : ''}`}>
                <span className="dl-icon">
                  <Icon name="phone" />
                </span>
                <h3>iPhone and iPad</h3>
                <p>Adds Hub CO to your home screen as a full-screen app.</p>
                <ol>
                  <li>Open this page in Safari.</li>
                  <li>
                    Tap Share <span aria-hidden="true">(the square with an arrow)</span>.
                  </li>
                  <li>
                    Tap <b>Add to Home Screen</b>, then Add.
                  </li>
                </ol>
              </article>

              <article className="dl-card">
                <span className="dl-icon">
                  <Icon name="globe" />
                </span>
                <h3>Any browser</h3>
                <p>No install needed. Sign in from any up-to-date browser on a computer you trust.</p>
                <ol>
                  <li>Go to this website.</li>
                  <li>Sign in with your work email.</li>
                  <li>Enter your password to unlock your messages on that device.</li>
                </ol>
                <Link className="btn" to={signedIn ? '/app' : '/signin'}>
                  {signedIn ? 'Open Hub CO' : 'Sign in'}
                </Link>
              </article>
            </div>

            <p className="dl-foot">
              <Icon name="shield" /> Each device you sign in to holds its own copy of your key, protected by your password.
              Signing out removes it.
            </p>
          </div>
        </section>
      </main>

      <footer className="l-foot">
        <div className="l-wrap l-foot-inner">
          <Logo size={24} />
          <nav aria-label="Legal">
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
