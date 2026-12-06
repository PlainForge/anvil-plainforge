import { Fragment, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, limitToLast, orderBy, query, serverTimestamp } from 'firebase/firestore';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUp, MessagesSquare, Trash2 } from 'lucide-react';
import { db } from '../firebase';
import Linkify from './Linkify';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useQuerySnapshot } from '../hooks/useFirestore';
import { formatDayLabel, formatTime, toDate } from '../lib/time';
import Avatar from './Avatar';
import EmptyState, { Spinner } from './EmptyState';

const GROUP_GAP_MS = 5 * 60 * 1000;
const isTouch = () => window.matchMedia('(pointer: coarse)').matches;

/**
 * Realtime message thread. `path` is the Firestore collection path segments,
 * e.g. ['projects', id, 'messages'] for group chat or [..., 'comments'] for discussions.
 */
export default function Chat({ path, placeholder = 'Write a message…', emptyTitle = 'No messages yet', emptyText = 'Start the conversation.', className = '' }) {
  const key = path.join('/');
  const { user } = useAuth();
  const { isManager } = useData();
  const lookup = useUserLookup();
  const toast = useToast();
  const { data: messages, loading } = useQuerySnapshot(
    () => query(collection(db, ...path), orderBy('createdAt'), limitToLast(300)),
    [key],
  );
  const [text, setText] = useState('');
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const stickToBottom = useRef(true);
  const [selected, setSelected] = useState(null);

  useLayoutEffect(() => {
    const el = listRef.current;
    if (el && stickToBottom.current) el.scrollTo({ top: el.scrollHeight, behavior: messages.length > 0 ? 'smooth' : 'auto' });
  }, [messages.length]);

  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 160)}px`;
  }, [text]);

  const rows = useMemo(() => {
    let prev = null;
    return messages.map((m) => {
      const at = toDate(m.createdAt) || new Date();
      const newDay = !prev || prev.at.toDateString() !== at.toDateString();
      const grouped = !!prev && !newDay && prev.authorId === m.authorId && at - prev.at < GROUP_GAP_MS;
      prev = { at, authorId: m.authorId };
      return { ...m, at, newDay, grouped };
    });
  }, [messages]);

  const send = async (e) => {
    e?.preventDefault();
    const value = text.trim();
    if (!value) return;
    setText('');
    stickToBottom.current = true;
    try {
      await addDoc(collection(db, ...path), { text: value.slice(0, 4000), authorId: user.uid, createdAt: serverTimestamp() });
    } catch (err) {
      setText(value);
      toast.error(err);
    }
  };

  const remove = async (id) => {
    try {
      await deleteDoc(doc(db, ...path, id));
    } catch (err) {
      toast.error(err);
    }
  };

  const onKeyDown = (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !isTouch()) {
      e.preventDefault();
      send();
    }
  };

  return (
    <div className={`chat ${className}`}>
      <div
        className="chat-list"
        ref={listRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
      >
        {loading ? (
          <div className="center-fill">
            <Spinner />
          </div>
        ) : rows.length === 0 ? (
          <EmptyState icon={<MessagesSquare size={28} />} title={emptyTitle}>
            {emptyText}
          </EmptyState>
        ) : (
          <AnimatePresence initial={false}>
            {rows.map((m) => {
              const author = lookup(m.authorId);
              const mine = m.authorId === user.uid;
              return (
                <Fragment key={m.id}>
                  {m.newDay && (
                    <div className="chat-day">
                      <span>{formatDayLabel(m.at)}</span>
                    </div>
                  )}
                  <motion.div
                    className={`msg ${m.grouped ? 'grouped' : ''} ${selected === m.id ? 'selected' : ''}`}
                    onClick={() => setSelected((s) => (s === m.id ? null : m.id))}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, height: 0, marginTop: 0 }}
                    transition={{ duration: 0.18 }}
                  >
                    <div className="msg-gutter">
                      {m.grouped ? <span className="msg-time-hover">{formatTime(m.at)}</span> : <Avatar user={author} size={34} />}
                    </div>
                    <div className="msg-main">
                      {!m.grouped && (
                        <div className="msg-head">
                          <span className="msg-author">{author.displayName}</span>
                          <span className="msg-time">{formatTime(m.at)}</span>
                        </div>
                      )}
                      <div className="msg-text">
                        <Linkify text={m.text} />
                      </div>
                    </div>
                    {(mine || isManager) && (
                      <button className="btn-icon sm msg-action" onClick={(e) => {
                          e.stopPropagation();
                          remove(m.id);
                        }}
                        aria-label="Delete message" title="Delete">
                        <Trash2 size={14} />
                      </button>
                    )}
                  </motion.div>
                </Fragment>
              );
            })}
          </AnimatePresence>
        )}
      </div>
      <form className="composer" onSubmit={send}>
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={onKeyDown}
          placeholder={placeholder}
          maxLength={4000}
          enterKeyHint="send"
        />
        <button className="btn btn-primary send-btn" type="submit" disabled={!text.trim()} aria-label="Send">
          <ArrowUp size={18} strokeWidth={2.5} />
        </button>
      </form>
    </div>
  );
}
