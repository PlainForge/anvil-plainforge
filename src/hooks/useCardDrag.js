import { useCallback, useEffect, useRef, useState } from 'react';

const HOLD_MS = 280; // touch: press and hold this long to pick a card up
const TOUCH_SLOP = 8; // touch: moving further than this before the hold ends means "scroll", not "drag"
const MOUSE_SLOP = 5; // mouse/pen: movement needed before a press becomes a drag
const EDGE = 48; // px from a scroll container's edge where auto-scroll kicks in
const MAX_SPEED = 14; // px per frame at the very edge

function dropTargetAt(x, y) {
  return document.elementFromPoint(x, y)?.closest('[data-drop-status]')?.dataset.dropStatus ?? null;
}

function edgeSpeed(pos, start, end) {
  if (pos < start + EDGE) return -MAX_SPEED * Math.min(1, (start + EDGE - pos) / EDGE);
  if (pos > end - EDGE) return MAX_SPEED * Math.min(1, (pos - (end - EDGE)) / EDGE);
  return 0;
}

/**
 * Pointer-based drag and drop for task cards, working with mouse, pen and touch.
 * Drop targets are any elements with `data-drop-status="<status>"`.
 * Scroll containers marked `data-drag-scroll` auto-scroll while a card is held near their edges.
 */
export function useCardDrag({ canDrag, onDrop }) {
  const [drag, setDrag] = useState(null); // { task, x, y, offX, offY, width }
  const [over, setOver] = useState(null);
  const onDropRef = useRef(onDrop);
  const canDragRef = useRef(canDrag);
  const cancelRef = useRef(null);
  const draggedRef = useRef(false);

  useEffect(() => {
    onDropRef.current = onDrop;
    canDragRef.current = canDrag;
  });

  useEffect(() => () => cancelRef.current?.(), []);

  const bind = useCallback(
    (task) => ({
      onPointerDown: (e) => {
        draggedRef.current = false;
        if (e.button !== 0 || !e.isPrimary || !canDragRef.current(task)) return;
        if (e.target.closest('button, a, input, select, textarea, [data-no-drag]')) return;
        cancelRef.current?.();

        const rect = e.currentTarget.getBoundingClientRect();
        const touch = e.pointerType === 'touch';
        const p = { id: e.pointerId, sx: e.clientX, sy: e.clientY, x: e.clientX, y: e.clientY };
        let active = false;
        let target = null;
        let raf = 0;

        const setTarget = (t) => {
          if (t !== target) {
            target = t;
            setOver(t);
          }
        };

        const autoScroll = () => {
          const els = document.elementsFromPoint(p.x, p.y);
          const seen = new Set();
          for (const el of els) {
            const box = el.closest('[data-drag-scroll]');
            if (!box || seen.has(box)) continue;
            seen.add(box);
            const r = box.getBoundingClientRect();
            const dx = box.scrollWidth > box.clientWidth ? edgeSpeed(p.x, r.left, r.right) : 0;
            const dy = box.scrollHeight > box.clientHeight ? edgeSpeed(p.y, r.top, r.bottom) : 0;
            if (dx) box.scrollLeft += dx;
            if (dy) box.scrollTop += dy;
          }
          setTarget(dropTargetAt(p.x, p.y));
          raf = requestAnimationFrame(autoScroll);
        };

        const begin = () => {
          if (active) return;
          active = true;
          draggedRef.current = true;
          document.body.classList.add('card-dragging');
          window.getSelection?.()?.removeAllRanges();
          if (touch) navigator.vibrate?.(8);
          setDrag({ task, x: p.x, y: p.y, offX: p.sx - rect.left, offY: p.sy - rect.top, width: rect.width });
          setTarget(dropTargetAt(p.x, p.y));
          raf = requestAnimationFrame(autoScroll);
        };

        const onMove = (ev) => {
          if (ev.pointerId !== p.id) return;
          p.x = ev.clientX;
          p.y = ev.clientY;
          if (!active) {
            const dist = Math.hypot(p.x - p.sx, p.y - p.sy);
            if (touch) {
              if (dist > TOUCH_SLOP) finish(false); // the user is scrolling
              return;
            }
            if (dist < MOUSE_SLOP) return;
            begin();
          }
          setDrag((d) => d && { ...d, x: p.x, y: p.y });
          setTarget(dropTargetAt(p.x, p.y));
        };
        // While a card is held, stop the page from scrolling under the finger.
        const onTouchMove = (ev) => active && ev.cancelable && ev.preventDefault();
        const onUp = (ev) => ev.pointerId === p.id && finish(ev.type === 'pointerup');
        const onKey = (ev) => ev.key === 'Escape' && finish(false);
        const timer = touch ? setTimeout(begin, HOLD_MS) : 0;

        function finish(commit) {
          clearTimeout(timer);
          cancelAnimationFrame(raf);
          window.removeEventListener('pointermove', onMove);
          window.removeEventListener('pointerup', onUp);
          window.removeEventListener('pointercancel', onUp);
          window.removeEventListener('touchmove', onTouchMove);
          window.removeEventListener('keydown', onKey);
          cancelRef.current = null;
          if (!active) return;
          document.body.classList.remove('card-dragging');
          if (commit && target && target !== (task.status || 'todo')) onDropRef.current(task, target);
          setDrag(null);
          setOver(null);
        }

        cancelRef.current = () => finish(false);
        window.addEventListener('pointermove', onMove);
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        window.addEventListener('touchmove', onTouchMove, { passive: false });
        window.addEventListener('keydown', onKey);
      },
      // Long-press on Android/iOS would otherwise open the context menu or callout.
      onContextMenu: (e) => cancelRef.current && e.pointerType !== 'mouse' && e.preventDefault(),
    }),
    [],
  );

  /** True if the press that produced this click was a drag (so the click should not open the task). */
  const consumeDrag = useCallback(() => {
    const was = draggedRef.current;
    draggedRef.current = false;
    return was;
  }, []);

  return { drag, over, bind, consumeDrag };
}
