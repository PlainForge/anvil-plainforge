import { Fragment, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, limitToLast, orderBy, query, serverTimestamp } from 'firebase/firestore';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUp, AtSign, MessagesSquare, Trash2 } from 'lucide-react';
import { db } from '../firebase';
import Linkify from './Linkify';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useQuerySnapshot } from '../hooks/useFirestore';
import { formatDayLabel, formatTime, toDate } from '../lib/time';
import Avatar from './Avatar';
import { isManagerRole } from '../lib/roles';
import EmptyState, { Spinner } from './EmptyState';
import { PanelVisibleContext } from './SidePanel';

const GROUP_GAP_MS = 5 * 60 * 1000;

/** The page a chat's notifications link to (see notifications in functions/index.js), or null. */
function notificationPage(path, meId) {
  const [root, a, b, c] = path;
  if (root === 'dms') {
    const other = String(a).split('_').find((id) => id !== meId);
    return other ? `/users/${other}` : null;
  }
  if (root !== 'projects') return null;
  if (b === 'messages') return `/projects/${a}/chat`;
  if (b === 'tasks' || b === 'items') return `/projects/${a}/${b}/${c}`;
  return null;
}

/**
 * While a chat is on screen, its notifications are already seen: remove them, including ones
 * that arrive while it stays open.
 */
function useClearChatNotifications(path, meId) {
  const visible = useContext(PanelVisibleContext);
  const { notifications, dismiss } = useData();
  const page = notificationPage(path, meId);
  const [pageVisible, setPageVisible] = useState(() => document.visibilityState === 'visible');

  useEffect(() => {
    const onChange = () => setPageVisible(document.visibilityState === 'visible');
    document.addEventListener('visibilitychange', onChange);
    return () => document.removeEventListener('visibilitychange', onChange);
  }, []);

  useEffect(() => {
    if (!visible || !pageVisible || !page) return;
    notifications.filter((n) => n.link && n.link.split('?')[0] === page).forEach((n) => dismiss(n));
  }, [visible, pageVisible, page, notifications, dismiss]);
}
const isTouch = () => window.matchMedia('(pointer: coarse)').matches;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// The "@query" being typed right before the caret.
const MENTION_QUERY = /(?:^|\s)@([^\s@]{0,30})$/;

/** Users whose "@Display Name" appears in the text (longest names first, so "@Sam Chen" beats "@Sam"). */
function findMentions(text, users) {
  const found = [];
  let rest = text;
  for (const u of [...users].sort((a, b) => b.displayName.length - a.displayName.length)) {
    const re = new RegExp(`(^|[^\\w@])@${escapeRe(u.displayName)}(?![\\w])`, 'i');
    if (re.test(rest)) {
      found.push(u.id);
      rest = rest.replace(re, '$1');
    }
  }
  return found;
}

/** Message text with links, and @mentions of the tagged people highlighted. */
function MessageText({ text, mentions, lookup, meId }) {
  const people = (mentions || []).map(lookup).filter((u) => u.displayName && !u.removed);
  if (!people.length) return <Linkify text={text} />;
  const byName = Object.fromEntries(people.map((u) => [u.displayName.toLowerCase(), u]));
  const names = people.map((u) => escapeRe(u.displayName)).sort((a, b) => b.length - a.length);
  const re = new RegExp(`@(${names.join('|')})(?![\\w])`, 'gi');
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index > last) parts.push(<Linkify key={`t${last}`} text={text.slice(last, m.index)} />);
    const u = byName[m[1].toLowerCase()];
    parts.push(
      <span key={`m${m.index}`} className={`mention ${u?.id === meId ? 'me' : ''}`}>
        @{u?.displayName || m[1]}
      </span>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(<Linkify key={`t${last}`} text={text.slice(last)} />);
  return <>{parts}</>;
}

/**
 * Realtime message thread. `path` is the Firestore collection path segments,
 * e.g. ['projects', id, 'messages'] for group chat or [..., 'comments'] for discussions.
 */
export default function Chat({ path, placeholder = 'Write a message…', emptyTitle = 'No messages yet', emptyText = 'Start the conversation.', className = '', canModerate }) {
  const key = path.join('/');
  const { user } = useAuth();
  const { isManager, users, projectById } = useData();
  const moderator = canModerate ?? isManager;
  useClearChatNotifications(path, user.uid);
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
  const [suggest, setSuggest] = useState(null); // { query, start, active }

  // Who can be tagged: everyone who can read this chat, except yourself.
  const mentionable = useMemo(() => {
    let allowed;
    if (path[0] === 'dms') {
      const ids = String(path[1]).split('_');
      allowed = (u) => ids.includes(u.id);
    } else {
      const members = projectById[path[1]]?.members || [];
      allowed = (u) => isManagerRole(u.role) || members.includes(u.id);
    }
    return users.filter((u) => u.id !== user.uid && allowed(u));
  }, [users, projectById, key, user.uid]); // eslint-disable-line react-hooks/exhaustive-deps

  const suggestions = useMemo(() => {
    if (!suggest) return [];
    const q = suggest.query.toLowerCase();
    return mentionable
      .filter((u) => !q || u.displayName.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || u.displayName.toLowerCase().startsWith(q) || u.githubLogin?.toLowerCase().startsWith(q))
      .slice(0, 6);
  }, [suggest, mentionable]);

  const updateSuggest = (value, caret) => {
    const m = MENTION_QUERY.exec(value.slice(0, caret));
    setSuggest(m && mentionable.length ? { query: m[1], start: caret - m[1].length - 1, active: 0 } : null);
  };

  const insertMention = (u) => {
    const el = inputRef.current;
    const caret = el?.selectionStart ?? text.length;
    const before = text.slice(0, suggest.start);
    const after = text.slice(caret);
    const insert = `@${u.displayName} `;
    const next = `${before}${insert}${after.replace(/^ /, '')}`;
    setText(next);
    setSuggest(null);
    requestAnimationFrame(() => {
      el?.focus();
      const pos = before.length + insert.length;
      el?.setSelectionRange(pos, pos);
    });
  };

  useEffect(() => setSuggest(null), [key]);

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
    setSuggest(null);
    stickToBottom.current = true;
    const body = value.slice(0, 4000);
    const mentions = findMentions(body, mentionable).slice(0, 20);
    try {
      await addDoc(collection(db, ...path), { text: body, authorId: user.uid, createdAt: serverTimestamp(), ...(mentions.length ? { mentions } : {}) });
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
    if (suggest && suggestions.length) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const step = e.key === 'ArrowDown' ? 1 : -1;
        setSuggest((s) => ({ ...s, active: (s.active + step + suggestions.length) % suggestions.length }));
        return;
      }
      if ((e.key === 'Enter' || e.key === 'Tab') && !e.nativeEvent.isComposing) {
        e.preventDefault();
        insertMention(suggestions[suggest.active] || suggestions[0]);
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        setSuggest(null);
        return;
      }
    }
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
                      <div className={`msg-text ${m.mentions?.includes(user.uid) ? 'mentions-me' : ''}`}>
                        <MessageText text={m.text} mentions={m.mentions} lookup={lookup} meId={user.uid} />
                      </div>
                    </div>
                    {(mine || moderator) && (
                      <button className="btn-icon sm msg-action" onClick={(e) => {
                          e.stopPropagation();
                          remove(m.id);
                        }}
                        aria-label="Delete message" data-tip="Delete">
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
        <AnimatePresence>
          {suggest && suggestions.length > 0 && (
            <motion.div
              className="mention-menu"
              role="listbox"
              aria-label="Tag someone"
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6, transition: { duration: 0.1 } }}
              transition={{ duration: 0.12 }}
            >
              <div className="mention-head">
                <AtSign size={12} /> Tag someone
              </div>
              {suggestions.map((u, i) => (
                <button
                  key={u.id}
                  type="button"
                  role="option"
                  aria-selected={i === suggest.active}
                  className={`mention-option ${i === suggest.active ? 'active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerEnter={() => setSuggest((s) => (s ? { ...s, active: i } : s))}
                  onClick={() => insertMention(u)}
                >
                  <Avatar user={u} size={22} status tip={false} />
                  <span className="grow">{u.displayName}</span>
                  {u.githubLogin && <span className="muted small">@{u.githubLogin}</span>}
                </button>
              ))}
            </motion.div>
          )}
        </AnimatePresence>
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            updateSuggest(e.target.value, e.target.selectionStart ?? e.target.value.length);
          }}
          onSelect={(e) => updateSuggest(e.currentTarget.value, e.currentTarget.selectionStart ?? 0)}
          onBlur={() => setTimeout(() => setSuggest(null), 120)}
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
