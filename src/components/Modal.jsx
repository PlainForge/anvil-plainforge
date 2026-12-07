import { useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';

// Open modals, innermost last: Escape closes only the top one (e.g. a picker opened from a form).
const stack = [];

export default function Modal({ open, onClose, title, children, footer, size = 'md' }) {
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useEffect(() => {
    if (!open) return undefined;
    const token = {};
    stack.push(token);
    const onKey = (e) => e.key === 'Escape' && stack[stack.length - 1] === token && closeRef.current?.();
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      stack.splice(stack.indexOf(token), 1);
    };
  }, [open]);

  // Phones: once the on-screen keyboard has opened, bring the focused field into view.
  const onFocusIn = (e) => {
    if (!window.matchMedia('(pointer: coarse)').matches || !e.target.matches('input, textarea, [contenteditable="true"]')) return;
    const el = e.target;
    setTimeout(() => el.isConnected && el.scrollIntoView({ block: 'center', behavior: 'smooth' }), 320);
  };

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="modal-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}
        >
          <motion.div
            className={`modal modal-${size}`}
            role="dialog"
            aria-modal="true"
            initial={{ opacity: 0, y: 24, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 16, scale: 0.98 }}
            transition={{ type: 'spring', stiffness: 420, damping: 34 }}
          >
            <header className="modal-header">
              <h2>{title}</h2>
              <button className="btn-icon" onClick={onClose} aria-label="Close">
                <X size={18} />
              </button>
            </header>
            <div className="modal-body" onFocus={onFocusIn}>
              {children}
            </div>
            {footer && <footer className="modal-footer">{footer}</footer>}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export function ConfirmModal({ open, onClose, onConfirm, title, children, confirmLabel = 'Confirm', danger = false, busy = false }) {
  return (
    <Modal
      open={open}
      onClose={busy ? undefined : onClose}
      title={title}
      size="sm"
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button className={`btn ${danger ? 'btn-danger' : 'btn-primary'}`} onClick={onConfirm} disabled={busy}>
            {busy ? 'Working…' : confirmLabel}
          </button>
        </>
      }
    >
      <div className="confirm-text">{children}</div>
    </Modal>
  );
}
