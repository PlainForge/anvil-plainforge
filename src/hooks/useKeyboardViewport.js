import { useEffect } from 'react';

/**
 * iOS (Safari and home-screen apps) doesn't shrink the page when the on-screen keyboard opens;
 * it pans the page instead, which pushes headers and toolbars out of view. While the keyboard is
 * open, size the app to the visible area (--app-height) and undo the pan, so editors, chats and
 * their toolbars stay on screen. Android already resizes the page, so this does nothing there.
 */
export function useKeyboardViewport() {
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv || !window.matchMedia('(pointer: coarse)').matches) return undefined;
    const root = document.documentElement;
    let frame = 0;
    const update = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const open = window.innerHeight - vv.height > 120;
        root.classList.toggle('keyboard-open', open);
        if (open) {
          root.style.setProperty('--app-height', `${Math.round(vv.height)}px`);
          if (window.scrollY !== 0 || vv.offsetTop !== 0) window.scrollTo(0, 0);
        } else {
          root.style.removeProperty('--app-height');
        }
      });
    };
    vv.addEventListener('resize', update);
    vv.addEventListener('scroll', update);
    update();
    return () => {
      cancelAnimationFrame(frame);
      vv.removeEventListener('resize', update);
      vv.removeEventListener('scroll', update);
      root.classList.remove('keyboard-open');
      root.style.removeProperty('--app-height');
    };
  }, []);
}
