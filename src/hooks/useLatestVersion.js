import { useEffect } from 'react';

/* global __APP_VERSION__ */
const CURRENT = typeof __APP_VERSION__ === 'string' ? __APP_VERSION__ : 'dev';
const MIN_CHECK_GAP_MS = 15_000;

/**
 * Keeps the app on the latest deployed build.
 * iOS home-screen apps (and backgrounded tabs) resume from memory instead of reloading, so they can
 * keep running an old build for days. Each time the app is opened or comes back to the foreground,
 * this asks the server for /version.json (never cached) and reloads when a newer build is live.
 */
export function useLatestVersion() {
  useEffect(() => {
    if (CURRENT === 'dev') return undefined;
    let lastCheck = 0;
    let reloading = false;

    const check = async () => {
      if (reloading || Date.now() - lastCheck < MIN_CHECK_GAP_MS) return;
      lastCheck = Date.now();
      try {
        const res = await fetch(`/version.json?t=${Date.now()}`, { cache: 'no-store' });
        if (!res.ok) return;
        const { version } = await res.json();
        if (version && version !== CURRENT) {
          reloading = true;
          window.location.reload();
        }
      } catch {
        /* offline: keep running */
      }
    };

    const onVisible = () => document.visibilityState === 'visible' && check();
    // `persisted` = restored from the back/forward cache, i.e. a resume rather than a fresh load.
    const onPageShow = (e) => e.persisted && check();
    check();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pageshow', onPageShow);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('pageshow', onPageShow);
      window.removeEventListener('focus', onVisible);
    };
  }, []);
}
