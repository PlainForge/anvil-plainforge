import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { AtSign, Bell, BellOff, CheckCheck, LayoutDashboard, MessageCircle, X } from 'lucide-react';
import { useData, useUserLookup } from '../context/DataContext';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { formatRelative } from '../lib/time';
import Avatar from './Avatar';
import Modal from './Modal';

function describe(n, actor) {
  if (n.type === 'dm') return n.count > 1 ? `${actor.displayName} sent you ${n.count} messages` : `${actor.displayName} sent you a message`;
  return `${actor.displayName} mentioned you`;
}

/** The list of notifications; clicking one opens where it happened and marks it read. */
export function NotificationList({ items, onOpen, emptyText = 'You’re all caught up.' }) {
  const { markRead, dismiss } = useData();
  const lookup = useUserLookup();
  const navigate = useNavigate();

  if (!items.length)
    return (
      <div className="notif-empty">
        <BellOff size={22} />
        <span>{emptyText}</span>
      </div>
    );

  return (
    <ul className="notif-list">
      <AnimatePresence initial={false}>
        {items.map((n) => {
          const actor = lookup(n.actorId);
          const Icon = n.type === 'dm' ? MessageCircle : AtSign;
          return (
            <motion.li key={n.id} layout initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, height: 0 }} transition={{ duration: 0.15 }}>
              <div className={`notif-row ${n.read ? '' : 'unread'}`}>
                <button
                  type="button"
                  className="notif-main"
                  onClick={() => {
                    markRead(n);
                    onOpen?.();
                    if (n.link) navigate(n.link);
                  }}
                >
                  <span className="notif-avatar">
                    <Avatar user={actor} size={32} tip={false} />
                    <span className={`notif-kind kind-${n.type}`}>
                      <Icon size={10} strokeWidth={2.75} />
                    </span>
                  </span>
                  <span className="notif-text">
                    <span className="notif-title">{describe(n, actor)}</span>
                    {n.text && <span className="notif-snippet">“{n.text}”</span>}
                    <span className="notif-meta">
                      {n.context} · {formatRelative(n.createdAt)}
                    </span>
                  </span>
                  {!n.read && <span className="notif-dot" aria-label="Unread" />}
                </button>
                <button type="button" className="btn-icon sm notif-dismiss" onClick={() => dismiss(n)} aria-label="Dismiss" data-tip="Dismiss">
                  <X size={14} />
                </button>
              </div>
            </motion.li>
          );
        })}
      </AnimatePresence>
    </ul>
  );
}

/** "Mark all read" / "Clear" actions for a notification list. */
export function NotificationActions({ items }) {
  const { markAllRead, clearAll } = useData();
  const unread = items.some((n) => !n.read);
  if (!items.length) return null;
  return (
    <span className="notif-actions">
      {unread && (
        <button type="button" className="btn btn-ghost sm" onClick={() => markAllRead(items)}>
          <CheckCheck size={14} /> Mark all read
        </button>
      )}
      <button type="button" className="btn btn-ghost sm" onClick={() => clearAll(items)}>
        Clear
      </button>
    </span>
  );
}

/** Bell in the sidebar with the unread count; opens the notifications in a popover (a sheet on phones). */
export function NotificationsButton({ collapsed }) {
  const { notifications, unreadCount } = useData();
  const navigate = useNavigate();
  const wide = useMediaQuery('(min-width: 769px)');
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const btnRef = useRef(null);
  const popRef = useRef(null);

  useLayoutEffect(() => {
    if (!open || !wide) return;
    const r = btnRef.current.getBoundingClientRect();
    const width = Math.min(380, window.innerWidth - 16);
    const top = Math.max(8, Math.min(r.top, window.innerHeight - 520));
    setPos({ left: r.right + 10, top, width });
  }, [open, wide]);

  useEffect(() => {
    if (!open || !wide) return undefined;
    const onDown = (e) => !btnRef.current?.contains(e.target) && !popRef.current?.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open, wide]);

  const label = unreadCount ? `Notifications (${unreadCount} unread)` : 'Notifications';
  const body = (
    <>
      <NotificationList items={notifications} onOpen={() => setOpen(false)} />
      <div className="notif-pop-foot">
        <NotificationActions items={notifications} />
        <button
          type="button"
          className="btn btn-soft sm"
          onClick={() => {
            setOpen(false);
            navigate('/overview');
          }}
        >
          <LayoutDashboard size={14} /> Overview
        </button>
      </div>
    </>
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className={`side-item notif-btn ${open ? 'active' : ''}`}
        onClick={() => setOpen((o) => !o)}
        aria-label={label}
        aria-expanded={open}
        data-tip={collapsed ? label : undefined}
        data-tip-pos="right"
      >
        <span className="side-icon type-notif">
          <Bell size={16} />
          {unreadCount > 0 && <span className="notify-dot">{unreadCount > 99 ? '99+' : unreadCount}</span>}
        </span>
        <span className="side-label">Notifications</span>
        {unreadCount > 0 && <span className="side-badge">{unreadCount > 99 ? '99+' : unreadCount}</span>}
      </button>

      {wide ? (
        createPortal(
          <AnimatePresence>
            {open && pos && (
              <motion.div
                ref={popRef}
                className="notif-pop"
                role="dialog"
                aria-label="Notifications"
                style={{ left: pos.left, top: pos.top, width: pos.width }}
                initial={{ opacity: 0, x: -6, scale: 0.98 }}
                animate={{ opacity: 1, x: 0, scale: 1 }}
                exit={{ opacity: 0, x: -6, scale: 0.98, transition: { duration: 0.1 } }}
                transition={{ duration: 0.15 }}
              >
                <div className="notif-pop-head">
                  <strong>Notifications</strong>
                  {unreadCount > 0 && <span className="count-pill">{unreadCount} new</span>}
                </div>
                {body}
              </motion.div>
            )}
          </AnimatePresence>,
          document.body,
        )
      ) : (
        <Modal open={open} onClose={() => setOpen(false)} title="Notifications" size="md">
          {body}
        </Modal>
      )}
    </>
  );
}
