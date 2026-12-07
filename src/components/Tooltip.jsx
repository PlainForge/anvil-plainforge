import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

const GAP = 8;
const MARGIN = 8;

/**
 * App-wide tooltips. Any element with `data-tip="…"` shows its text right away on hover (and on
 * keyboard focus), instead of the browser's delayed `title` tooltip.
 * `data-tip-pos` picks the side: top (default), bottom, right or left. It flips when there's no room.
 * Touch input never shows tooltips.
 */
export default function TooltipLayer() {
  const [tip, setTip] = useState(null); // { text, rect, pos }
  const [style, setStyle] = useState(null);
  const boxRef = useRef(null);
  const currentRef = useRef(null);

  useEffect(() => {
    const read = (el) => ({ text: el.getAttribute('data-tip'), rect: el.getBoundingClientRect(), pos: el.getAttribute('data-tip-pos') || 'top' });
    const show = (el) => {
      currentRef.current = el;
      setTip(read(el));
    };
    const hide = () => {
      if (!currentRef.current) return;
      currentRef.current = null;
      setTip(null);
    };
    const tipTarget = (node) => {
      const el = node?.closest?.('[data-tip]');
      return el && el.getAttribute('data-tip') ? el : null;
    };

    const onOver = (e) => {
      if (e.pointerType === 'touch') return;
      const el = tipTarget(e.target);
      if (el === currentRef.current) return;
      if (el) show(el);
      else hide();
    };
    const onOut = (e) => {
      const cur = currentRef.current;
      if (cur && !cur.contains(e.relatedTarget)) hide();
    };
    const onFocus = (e) => {
      const el = tipTarget(e.target);
      if (el && e.target.matches?.(':focus-visible')) show(el);
    };
    const onKey = (e) => e.key === 'Escape' && hide();

    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('focusin', onFocus);
    document.addEventListener('focusout', hide);
    document.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    window.addEventListener('keydown', onKey);
    // The element may change its text or disappear while hovered (e.g. a route change).
    const watch = setInterval(() => {
      const cur = currentRef.current;
      if (!cur) return;
      if (!cur.isConnected || !cur.getAttribute('data-tip')) hide();
      else setTip((t) => (t && t.text !== cur.getAttribute('data-tip') ? read(cur) : t));
    }, 200);
    return () => {
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('focusin', onFocus);
      document.removeEventListener('focusout', hide);
      document.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
      window.removeEventListener('keydown', onKey);
      clearInterval(watch);
    };
  }, []);

  useLayoutEffect(() => {
    const box = boxRef.current;
    if (!tip || !box) {
      setStyle(null);
      return;
    }
    const { rect } = tip;
    const w = box.offsetWidth;
    const h = box.offsetHeight;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const fits = {
      top: rect.top - GAP - h >= MARGIN,
      bottom: rect.bottom + GAP + h <= vh - MARGIN,
      right: rect.right + GAP + w <= vw - MARGIN,
      left: rect.left - GAP - w >= MARGIN,
    };
    const opposite = { top: 'bottom', bottom: 'top', left: 'right', right: 'left' };
    const pos = fits[tip.pos] ? tip.pos : fits[opposite[tip.pos]] ? opposite[tip.pos] : 'bottom';
    let left;
    let top;
    if (pos === 'top' || pos === 'bottom') {
      left = rect.left + rect.width / 2 - w / 2;
      top = pos === 'top' ? rect.top - GAP - h : rect.bottom + GAP;
    } else {
      top = rect.top + rect.height / 2 - h / 2;
      left = pos === 'right' ? rect.right + GAP : rect.left - GAP - w;
    }
    left = Math.max(MARGIN, Math.min(left, vw - w - MARGIN));
    top = Math.max(MARGIN, Math.min(top, vh - h - MARGIN));
    setStyle({ left, top, pos });
  }, [tip]);

  if (!tip) return null;
  return createPortal(
    <div
      ref={boxRef}
      className={`tooltip ${style ? `show tip-${style.pos}` : ''}`}
      role="tooltip"
      style={style ? { left: style.left, top: style.top } : { left: -9999, top: -9999 }}
    >
      {tip.text}
    </div>,
    document.body,
  );
}
