import { Fragment, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { addDoc, collection, deleteDoc, doc, limitToLast, orderBy, query, serverTimestamp } from 'firebase/firestore';
import { Link } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUp, AtSign, Hash, MessagesSquare, Trash2 } from 'lucide-react';
import { db } from '../firebase';
import Linkify from './Linkify';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useAllTasks } from '../hooks/useAllTasks';
import { useQuerySnapshot } from '../hooks/useFirestore';
import { projectHas, TASK_STATUSES } from '../lib/constants';
import { ensureTaskNumbers, findTaskTags, splitTaskTags, taskTag } from '../lib/tasks';
import { formatDayLabel, formatTime, toDate } from '../lib/time';
import Avatar from './Avatar';
import { isManagerRole } from '../lib/roles';
import EmptyState, { Spinner } from './EmptyState';
import { ColorDot } from './Select';
import { PanelVisibleContext } from './SidePanel';
import TaskPopover from './TaskPopover';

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
// The same for "#query" (a task number or a word from its title).
const TASK_QUERY = /(?:^|\s)#([^\s#]{0,40})$/;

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

/** Text with web links, and @mentions linking to the tagged people's profiles. */
function MentionText({ text, mentions, lookup, meId }) {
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
      <Link key={`m${m.index}`} to={`/users/${u.id}`} className={`mention ${u.id === meId ? 'me' : ''}`} data-card={`user:${u.id}`} onClick={(e) => e.stopPropagation()}>
        @{u.displayName}
      </Link>,
    );
    last = m.index + m[0].length;
  }
  if (last < text.length) parts.push(<Linkify key={`t${last}`} text={text.slice(last)} />);
  return <>{parts}</>;
}

/** Message text: web links, @mentions, and #tags of linked tasks (`tasks`: tag → "projectId/taskId"). */
function MessageText({ text, tasks, onTask, ...rest }) {
  if (!tasks) return <MentionText text={text} {...rest} />;
  return splitTaskTags(text).map((part, i) => {
    if (!part.tag) return <MentionText key={i} text={part} {...rest} />;
    const ref = tasks[part.tag.toLowerCase()];
    if (!/^[\w-]+\/[\w-]+$/.test(ref || '')) return <Fragment key={i}>{part.tag}</Fragment>;
    return (
      <button
        key={i}
        type="button"
        className="task-tag"
        data-card={`task:${ref}`}
        aria-haspopup="dialog"
        onClick={(e) => {
          e.stopPropagation();
          onTask(ref, e.currentTarget);
        }}
      >
        {part.tag}
      </button>
    );
  });
}

/**
 * Realtime message thread. `path` is the Firestore collection path segments,
 * e.g. ['projects', id, 'messages'] for group chat or [..., 'comments'] for discussions.
 */
export default function Chat({ path, placeholder = 'Write a message…', emptyTitle = 'No messages yet', emptyText = 'Start the conversation.', className = '', canModerate }) {
  const key = path.join('/');
  const { user } = useAuth();
  const { isManager, users, usersById, projectById, myProjects } = useData();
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
  const [suggest, setSuggest] = useState(null); // { kind: 'user' | 'task', query, start, active }
  const [openTask, setOpenTask] = useState(null); // { ref, anchor }
  const onTask = useCallback((ref, anchor) => setOpenTask({ ref, anchor }), []);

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

  // Which tasks can be linked: the project's own, or in direct messages those of projects both people
  // can open. They're only loaded once a "#" is typed.
  const isDm = path[0] === 'dms';
  const taskProjects = useMemo(() => {
    let list = [projectById[path[1]]];
    if (isDm) {
      const other = usersById[String(path[1]).split('_').find((id) => id !== user.uid)];
      list = myProjects.filter((p) => isManagerRole(other?.role) || p.members?.includes(other?.id));
    }
    return list.filter((p) => p && projectHas(p, 'tasks')).map((p) => p.id);
  }, [projectById, usersById, myProjects, key, user.uid]); // eslint-disable-line react-hooks/exhaustive-deps
  const [needTasks, setNeedTasks] = useState(false);
  const { tasks } = useAllTasks(needTasks ? taskProjects : []);
  useEffect(() => {
    if (needTasks) taskProjects.forEach((pid) => ensureTaskNumbers(pid, tasks.filter((t) => t.projectId === pid)));
  }, [needTasks, taskProjects, tasks]);

  const suggestions = useMemo(() => {
    if (!suggest) return [];
    const q = suggest.query.toLowerCase();
    if (suggest.kind === 'task') {
      const num = (t) => String(t.github?.number ?? t.number);
      const rank = (t) => (q && num(t) === q ? 0 : t.status === 'done' ? 2 : 1);
      return tasks
        .filter((t) => taskTag(t) && (!q || num(t).startsWith(q) || t.title.toLowerCase().includes(q)))
        .sort((a, b) => rank(a) - rank(b) || (toDate(b.createdAt)?.getTime() ?? 0) - (toDate(a.createdAt)?.getTime() ?? 0))
        .slice(0, 6);
    }
    return mentionable
      .filter((u) => !q || u.displayName.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || u.displayName.toLowerCase().startsWith(q) || u.githubLogin?.toLowerCase().startsWith(q))
      .slice(0, 6);
  }, [suggest, mentionable, tasks]);

  const updateSuggest = (value, caret) => {
    const before = value.slice(0, caret);
    const user = mentionable.length ? MENTION_QUERY.exec(before) : null;
    const m = user || (taskProjects.length ? TASK_QUERY.exec(before) : null);
    if (taskProjects.length && value.includes('#')) setNeedTasks(true);
    setSuggest(m ? { kind: user ? 'user' : 'task', query: m[1], start: caret - m[1].length - 1, active: 0 } : null);
  };

  /** Puts the chosen person or task in place of the "@…" or "#…" being typed. */
  const insertSuggestion = (s) => {
    const el = inputRef.current;
    const caret = el?.selectionStart ?? text.length;
    const before = text.slice(0, suggest.start);
    const after = text.slice(caret);
    const insert = `${suggest.kind === 'task' ? taskTag(s, isDm) : `@${s.displayName}`} `;
    const next = `${before}${insert}${after.replace(/^ /, '')}`;
    setText(next);
    setSuggest(null);
    requestAnimationFrame(() => {
      el?.focus();
      const pos = before.length + insert.length;
      el?.setSelectionRange(pos, pos);
    });
  };

  useEffect(() => {
    setSuggest(null);
    setOpenTask(null);
  }, [key]);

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
    const taskTags = findTaskTags(body, tasks, isDm);
    try {
      await addDoc(collection(db, ...path), { text: body, authorId: user.uid, createdAt: serverTimestamp(), ...(mentions.length ? { mentions } : {}), ...(taskTags ? { tasks: taskTags } : {}) });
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
        insertSuggestion(suggestions[suggest.active] || suggestions[0]);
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
                        <MessageText text={m.text} mentions={m.mentions} tasks={m.tasks} onTask={onTask} lookup={lookup} meId={user.uid} />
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
              aria-label={suggest.kind === 'task' ? 'Link a task' : 'Tag someone'}
              initial={{ opacity: 0, y: 6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: 6, transition: { duration: 0.1 } }}
              transition={{ duration: 0.12 }}
            >
              <div className="mention-head">
                {suggest.kind === 'task' ? <Hash size={12} /> : <AtSign size={12} />} {suggest.kind === 'task' ? 'Link a task' : 'Tag someone'}
              </div>
              {suggestions.map((s, i) => (
                <button
                  key={suggest.kind === 'task' ? `${s.projectId}/${s.id}` : s.id}
                  type="button"
                  role="option"
                  aria-selected={i === suggest.active}
                  className={`mention-option ${i === suggest.active ? 'active' : ''}`}
                  onMouseDown={(e) => e.preventDefault()}
                  onPointerEnter={() => setSuggest((cur) => (cur ? { ...cur, active: i } : cur))}
                  onClick={() => insertSuggestion(s)}
                >
                  {suggest.kind === 'task' ? (
                    <>
                      <ColorDot color={TASK_STATUSES[s.status || 'todo'].color} />
                      <span className="mention-tag">{taskTag(s, isDm)}</span>
                      <span className="grow mention-title">{s.title}</span>
                      {isDm && <span className="muted small mention-project">{projectById[s.projectId]?.name}</span>}
                    </>
                  ) : (
                    <>
                      <Avatar user={s} size={22} status tip={false} />
                      <span className="grow">{s.displayName}</span>
                      {s.githubLogin && <span className="muted small">@{s.githubLogin}</span>}
                    </>
                  )}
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
      {openTask && <TaskPopover key={openTask.ref} taskRef={openTask.ref} anchor={openTask.anchor} onClose={() => setOpenTask(null)} />}
    </div>
  );
}
