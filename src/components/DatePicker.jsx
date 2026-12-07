import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { CalendarDays, ChevronLeft, ChevronRight, X } from 'lucide-react';

const WEEKDAYS = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const parse = (v) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return null;
  const [y, m, d] = v.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

function monthDays(month) {
  const first = new Date(month.getFullYear(), month.getMonth(), 1);
  const offset = (first.getDay() + 6) % 7;
  return Array.from({ length: 42 }, (_, i) => new Date(month.getFullYear(), month.getMonth(), 1 - offset + i));
}

/**
 * Date field with the app's own calendar popover (instead of the browser's date input).
 * value / onChange use "YYYY-MM-DD" strings; '' means no date. `clearable` adds "No date".
 */
export default function DatePicker({ value, onChange, placeholder = 'No date', clearable = true, ariaLabel = 'Date' }) {
  const selected = parse(value);
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => selected || new Date());
  const [focus, setFocus] = useState(() => selected || new Date());
  const [pos, setPos] = useState(null);
  const triggerRef = useRef(null);
  const popRef = useRef(null);
  const today = iso(new Date());

  const place = useCallback(() => {
    const r = triggerRef.current?.getBoundingClientRect();
    if (!r) return;
    const width = 300;
    const h = popRef.current?.offsetHeight || 380;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const left = Math.max(8, Math.min(r.left, vw - width - 8));
    const below = vh - r.bottom - 8;
    const up = below < h && r.top > below;
    setPos({ left, top: up ? Math.max(8, r.top - 6 - h) : r.bottom + 6, up });
  }, []);

  const openPicker = () => {
    const start = selected || new Date();
    setMonth(start);
    setFocus(start);
    place();
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (!open) return undefined;
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => {
      window.removeEventListener('resize', place);
      window.removeEventListener('scroll', place, true);
    };
  }, [open, place]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => !triggerRef.current?.contains(e.target) && !popRef.current?.contains(e.target) && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    return () => document.removeEventListener('pointerdown', onDown);
  }, [open]);

  const choose = (d) => {
    onChange(d ? iso(d) : '');
    setOpen(false);
    triggerRef.current?.focus();
  };

  const moveFocus = (d) => {
    setFocus(d);
    if (d.getMonth() !== month.getMonth() || d.getFullYear() !== month.getFullYear()) setMonth(new Date(d.getFullYear(), d.getMonth(), 1));
  };

  const onKeyDown = (e) => {
    if (!open) {
      if (['ArrowDown', 'Enter', ' '].includes(e.key)) {
        e.preventDefault();
        openPicker();
      }
      return;
    }
    const steps = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (steps[e.key]) {
      e.preventDefault();
      moveFocus(addDays(focus, steps[e.key]));
    } else if (e.key === 'PageUp' || e.key === 'PageDown') {
      e.preventDefault();
      moveFocus(new Date(focus.getFullYear(), focus.getMonth() + (e.key === 'PageUp' ? -1 : 1), focus.getDate()));
    } else if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      choose(focus);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation(); // keep a surrounding modal open
      setOpen(false);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  const label = selected
    ? selected.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric', year: selected.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined })
    : placeholder;
  const shift = (n) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));
  const quick = [
    { label: 'Today', date: new Date() },
    { label: 'Tomorrow', date: addDays(new Date(), 1) },
    { label: 'Next week', date: addDays(new Date(), 7) },
  ];

  return (
    <>
      <span className="date-field">
        <button
          ref={triggerRef}
          type="button"
          className={`select-trigger select-field date-trigger ${open ? 'open' : ''}`}
          onClick={() => (open ? setOpen(false) : openPicker())}
          onKeyDown={onKeyDown}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={`${ariaLabel}: ${selected ? label : 'none'}`}
        >
          <CalendarDays size={16} className="select-lead muted" />
          <span className={`select-value ${selected ? '' : 'placeholder'}`}>{label}</span>
        </button>
        {clearable && selected && (
          <button type="button" className="btn-icon sm date-clear" onClick={() => onChange('')} aria-label="Remove date" data-tip="Remove date">
            <X size={14} />
          </button>
        )}
      </span>

      {createPortal(
        <AnimatePresence>
          {open && pos && (
            <motion.div
              ref={popRef}
              className="date-pop"
              role="dialog"
              aria-label="Choose a date"
              style={{ left: pos.left, top: pos.top }}
              initial={{ opacity: 0, y: pos.up ? 6 : -6, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97, transition: { duration: 0.1 } }}
              transition={{ duration: 0.15 }}
              onMouseDown={(e) => e.preventDefault()}
            >
              <div className="date-head">
                <strong>{month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</strong>
                <button type="button" className="btn-icon sm" onClick={() => shift(-1)} aria-label="Previous month">
                  <ChevronLeft size={16} />
                </button>
                <button type="button" className="btn-icon sm" onClick={() => shift(1)} aria-label="Next month">
                  <ChevronRight size={16} />
                </button>
              </div>
              <div className="date-grid" role="grid">
                {WEEKDAYS.map((d) => (
                  <span key={d} className="date-wd">
                    {d}
                  </span>
                ))}
                {monthDays(month).map((d) => {
                  const key = iso(d);
                  return (
                    <button
                      key={key}
                      type="button"
                      role="gridcell"
                      aria-selected={key === value}
                      className={`date-day ${d.getMonth() !== month.getMonth() ? 'outside' : ''} ${key === today ? 'today' : ''} ${key === value ? 'selected' : ''} ${key === iso(focus) ? 'focus' : ''}`}
                      onClick={() => choose(d)}
                    >
                      {d.getDate()}
                    </button>
                  );
                })}
              </div>
              <div className="date-quick">
                {quick.map((q) => (
                  <button key={q.label} type="button" className="preset-chip" onClick={() => choose(q.date)}>
                    {q.label}
                  </button>
                ))}
                {clearable && (
                  <button type="button" className="preset-chip ghost" onClick={() => choose(null)}>
                    No date
                  </button>
                )}
              </div>
            </motion.div>
          )}
        </AnimatePresence>,
        document.body,
      )}
    </>
  );
}
