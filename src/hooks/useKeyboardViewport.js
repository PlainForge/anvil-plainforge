import { useEffect } from 'react';

const isStandalone = () => window.navigator.standalone === true || window.matchMedia('(display-mode: standalone)').matches;

/**
 * Keeps the app sized to the screen on touch devices (sets --app-height on <html>).
 *
 * - Keyboard: iOS (Safari and home-screen apps) doesn't shrink the page when the on-screen keyboard
 *   opens; it pans the page instead, which pushes headers and toolbars out of view. While the
 *   keyboard is open, size the app to the visible area and undo the pan, so editors, chats and their
 *   toolbars stay on screen. Android already resizes the page.
 * - Home-screen apps: iOS sometimes reports 100dvh/innerHeight short by the status-bar height (or
 *   doesn't restore it after the keyboard closes), leaving a gap under the app. A standalone app
 *   always fills the whole screen, so use the screen height when the reported one is smaller.
 */
export function useKeyboardViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv || !window.matchMedia('(pointer: coarse)').matches) return undefined;
    const root = document.documentElement;
    const standalone = isStandalone();
    let frame = 0;

    const screenHeight = () => {
      const landscape = window.matchMedia('(orientation: landscape)').matches;
      const { width, height } = window.screen;
      return landscape ? Math.min(width, height) : Math.max(width, height);
    };

    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const full = standalone ? Math.max(window.innerHeight, screenHeight()) : window.innerHeight;
        const open = full - vv.height > 120;
        root.classList.toggle('keyboard-open', open);
        if (open) {
          root.style.setProperty('--app-height', `${Math.round(vv.height)}px`);
          if (window.scrollY !== 0 || vv.offsetTop !== 0) window.scrollTo(0, 0);
        } else if (standalone && full > window.innerHeight + 1) {
          root.style.setProperty('--app-height', `${full}px`);
          if (window.scrollY !== 0) window.scrollTo(0, 0);
        } else {
          root.style.removeProperty('--app-height');
        }
      });
    };

    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    window.addEventListener('orientationchange', update);
    // Returning to the app from the background is when iOS most often gets the height wrong.
    document.addEventListener('visibilitychange', update);
    window.addEventListener('pageshow', update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      window.removeEventListener('orientationchange', update);
      document.removeEventListener('visibilitychange', update);
      window.removeEventListener('pageshow', update);
      root.classList.remove('keyboard-open');
      root.style.removeProperty('--app-height');
    };
  }, []);
}
