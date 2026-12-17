// Detects the Google Play (Trusted Web Activity) build. Google Play requires its
// own billing for digital subscriptions bought inside an Android app, so the Play
// build never shows purchase screens. Companies manage billing on the web.
const KEY = 'hubco-twa';

export function detectPlatform() {
  const params = new URLSearchParams(location.search);
  if (params.get('source') === 'twa' || document.referrer.startsWith('android-app://')) {
    try {
      localStorage.setItem(KEY, '1');
    } catch {
      /* ignore */
    }
  }
}

export function isPlayBuild(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
