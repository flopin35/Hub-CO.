const RELOAD_KEY = 'hubco:chunk-reload';

/** After a new release, an open tab can ask for files that no longer exist. */
export function isStaleChunk(e: unknown) {
  const msg = String((e as Error)?.message ?? e);
  return /dynamically imported module|Importing a module script failed|error loading dynamically imported|Failed to fetch|MIME type/i.test(msg);
}

/**
 * Loads the newest release. The offline copy kept by the service worker can
 * still point at files from the old release, so it is refreshed and dropped
 * first; otherwise a reload would bring back the same broken page.
 * Runs at most once per tab session, so it can never loop.
 */
export async function recoverFromStaleBuild(): Promise<boolean> {
  if (sessionStorage.getItem(RELOAD_KEY)) return false;
  sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  try {
    if ('serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
    }
    if ('caches' in window) {
      const names = await caches.keys();
      await Promise.all(names.filter((n) => n.includes('precache')).map((n) => caches.delete(n)));
    }
  } catch {
    // Reload anyway; the network copy is the newest one.
  }
  location.reload();
  return true;
}

/** A successful start clears the one-reload guard for the next update. */
export function clearStaleGuardSoon() {
  setTimeout(() => sessionStorage.removeItem(RELOAD_KEY), 10_000);
}

/** Catches missing files that fail outside React (lazy routes, preloads, styles). */
export function watchForStaleBuild() {
  window.addEventListener('vite:preloadError', (event) => {
    event.preventDefault();
    void recoverFromStaleBuild();
  });
  window.addEventListener('unhandledrejection', (event) => {
    if (isStaleChunk(event.reason)) void recoverFromStaleBuild();
  });
  // A stylesheet or script that came back as a web page instead of a file.
  window.addEventListener(
    'error',
    (event) => {
      const el = event.target as (HTMLLinkElement & HTMLScriptElement) | null;
      if (!el || (el.tagName !== 'LINK' && el.tagName !== 'SCRIPT')) return;
      if (el.tagName === 'LINK' && el.rel !== 'stylesheet' && el.rel !== 'modulepreload') return;
      const url = el.href || el.src || '';
      if (url.includes('/assets/')) void recoverFromStaleBuild();
    },
    true,
  );
}
