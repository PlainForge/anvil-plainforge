import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Check, ChevronDown } from 'lucide-react';

/**
 * Styled replacement for <select>.
 *
 * options: [{ value, label, icon?, hint? } | { divider: true }]
 * variant: 'field' (form input look) | 'chip' (filter pill)
 * For chips: `label` is shown while the value equals `defaultValue`; once changed the chip
 * highlights and shows the chosen option instead.
 */
export default function Select({
  value,
  onChange,
  options,
  variant = 'field',
  label,
  defaultValue,
  icon,
  align = 'start',
  ariaLabel,
  placeholder = 'Select…',
}) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [pos, setPos] = useState(null);
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const listId = useId();

  const choices = options.filter((o) => !o.divider);
  const selected = choices.find((o) => o.value === value);
  const changed = variant === 'chip' && defaultValue !== undefined && value !== defaultValue;

  const place = useCallback(() => {
    const t = triggerRef.current;
    if (!t) return;
    const r = t.getBoundingClientRect();
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const menuH = menuRef.current?.offsetHeight || Math.min(choices.length * 40 + 12, 320);
    const width = Math.min(Math.max(r.width, variant === 'chip' ? 220 : 0), vw - 16);
    let left = align === 'end' ? r.right - width : r.left;
    left = Math.max(8, Math.min(left, vw - width - 8));
    const spaceBelow = vh - r.bottom - 12;
    const up = spaceBelow < menuH && r.top > spaceBelow;
    setPos({
      left,
      width,
      up,
      top: up ? undefined : r.bottom + 6,
      bottom: up ? vh - r.top + 6 : undefined,
      maxHeight: Math.max(160, Math.min(340, (up ? r.top : spaceBelow) - 12)),
    });
  }, [choices.length, variant, align]);

  const openMenu = () => {
    place();
    setActive(Math.max(0, choices.findIndex((o) => o.value === value)));
    setOpen(true);
  };
  const close = () => setOpen(false);
  const choose = (o) => {
    onChange(o.value);
    close();
  };

  // Measure the real menu once rendered, and follow the trigger while scrolling/resizing.
  useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    const onMove = () => place();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => {
      if (!triggerRef.current?.contains(e.target) && !menuRef.current?.contains(e.target)) close();
    };
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  useEffect(() => {
    if (open) menuRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const onKeyDown = (e) => {
    if (!open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openMenu();
      }
      return;
    }
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // don't also close a surrounding modal
      close();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => Math.min(choices.length - 1, i + 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => Math.max(0, i - 1));
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActive(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActive(choices.length - 1);
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (choices[active]) choose(choices[active]);
    } else if (e.key === 'Tab') {
      close();
    }
  };

  const showLabel = variant === 'chip' && label && !changed;
  let index = -1;

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`select-trigger select-${variant} ${open ? 'open' : ''} ${changed ? 'changed' : ''}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel || label}
        onClick={() => (open ? close() : openMenu())}
        onKeyDown={onKeyDown}
      >
        {variant === 'chip' && icon && <span className="select-lead">{icon}</span>}
        {!showLabel && selected?.icon && <span className="select-lead">{selected.icon}</span>}
        <span className={`select-value ${!selected && !showLabel ? 'placeholder' : ''}`}>
          {showLabel ? label : selected?.label ?? placeholder}
        </span>
        <ChevronDown size={variant === 'chip' ? 14 : 16} className="select-chevron" />
      </button>

      {createPortal(
        <AnimatePresence>
          {open && pos && (
            <motion.div
              ref={menuRef}
              id={listId}
              role="listbox"
              className="select-menu"
              style={{ left: pos.left, width: pos.width, top: pos.top, bottom: pos.bottom, maxHeight: pos.maxHeight, transformOrigin: pos.up ? 'bottom' : 'top' }}
              initial={{ opacity: 0, y: pos.up ? 6 : -6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
              transition={{ duration: 0.15, ease: [0.2, 0.8, 0.2, 1] }}
            >
              {options.map((o, i) => {
                if (o.divider) return <div key={`d${i}`} className="select-divider" role="separator" />;
                index += 1;
                const idx = index;
                const isSelected = o.value === value;
                return (
                  <button
                    key={String(o.value)}
                    type="button"
                    role="option"
                    aria-selected={isSelected}
                    data-index={idx}
                    className={`select-option ${idx === active ? 'active' : ''} ${isSelected ? 'selected' : ''}`}
                    onPointerEnter={() => setActive(idx)}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => choose(o)}
                  >
                    {o.icon && <span className="select-option-icon">{o.icon}</span>}
                    <span className="select-option-text">
                      {o.label}
                      {o.hint && <span className="select-hint">{o.hint}</span>}
                    </span>
                    {isSelected && <Check size={15} className="select-check" />}
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}

export function ColorDot({ color }) {
  return <span className="color-dot" style={{ background: color }} />;
}
