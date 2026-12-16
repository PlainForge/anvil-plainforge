import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { mergeAttributes } from '@tiptap/react';
import Mention from '@tiptap/extension-mention';
import { AtSign, Hash } from 'lucide-react';
import { useData } from '../context/DataContext';
import { useAllTasks } from '../hooks/useAllTasks';
import { TASK_STATUSES, projectHas } from '../lib/constants';
import { ensureTaskNumbers, taskTag } from '../lib/tasks';
import { toDate } from '../lib/time';
import Avatar from './Avatar';
import ProjectIcon from './ProjectIcon';
import { ColorDot } from './Select';

/*
 * Tags in notes: "@" for people and projects, "#" for tasks. Each tag is a node in the note
 * (stored in its HTML as <span data-type="mention" data-kind data-id data-label>), shown as
 * "@Sam Chen", "@AI Shorts" or "#10001", with data-card for the hover card.
 *   user    → id: the user's id          label: their name
 *   project → id: the project's id       label: its name
 *   task    → id: "projectId/taskId"     label: its tag ("#10001", or "repo#12" for GitHub issues)
 */

export const MAX_NOTE_MENTIONS = 50;
const KINDS = ['user', 'project', 'task'];
const kindOf = (node) => (KINDS.includes(node.attrs.kind) ? node.attrs.kind : 'user');
const tagText = (node) => (kindOf(node) === 'task' ? node.attrs.label || '#' : `@${node.attrs.label || ''}`);

/**
 * The editor extension. `bridge` connects TipTap's suggestion lifecycle with the React menu
 * (NoteMentionMenu fills in its handlers).
 */
export function createNoteMention(bridge) {
  const suggestion = (char) => ({
    char,
    // The list is worked out by the menu, which has the app's data.
    items: () => [],
    render: () => ({
      onStart: (props) => bridge.open?.(char, props),
      onUpdate: (props) => bridge.open?.(char, props),
      onKeyDown: ({ event }) => bridge.keyDown?.(event) ?? false,
      onExit: () => bridge.close?.(),
    }),
  });

  return Mention.extend({
    addAttributes() {
      return {
        ...this.parent?.(),
        kind: {
          default: 'user',
          parseHTML: (el) => (KINDS.includes(el.getAttribute('data-kind')) ? el.getAttribute('data-kind') : 'user'),
          renderHTML: (attrs) => ({ 'data-kind': attrs.kind }),
        },
      };
    },
  }).configure({
    deleteTriggerWithBackspace: true,
    renderText: ({ node }) => tagText(node),
    renderHTML: ({ options, node }) => [
      'span',
      mergeAttributes(options.HTMLAttributes, { class: `mention tag-${kindOf(node)}`, 'data-card': `${kindOf(node)}:${node.attrs.id || ''}` }),
      tagText(node),
    ],
    suggestions: [suggestion('@'), suggestion('#')],
  });
}

/** Ids of the people tagged in a note's document. */
export function mentionedUsers(doc) {
  const ids = new Set();
  doc.descendants((node) => {
    if (node.type.name === 'mention' && kindOf(node) === 'user' && node.attrs.id) ids.add(node.attrs.id);
  });
  return [...ids].slice(0, MAX_NOTE_MENTIONS);
}

const MENU_WIDTH = 320;

/** The list of people, projects or tasks to tag, under the caret while "@…" or "#…" is typed. */
export function NoteMentionMenu({ bridge, meId }) {
  const { users, myProjects, projectById } = useData();
  const [state, setState] = useState(null); // { char, query, from, rect, command }
  const [active, setActive] = useState(0);
  const [dismissedAt, setDismissedAt] = useState(null);
  const [needTasks, setNeedTasks] = useState(false);
  const menu = useRef(null);
  const [pos, setPos] = useState(null);

  const taskProjects = useMemo(() => myProjects.filter((p) => projectHas(p, 'tasks')).map((p) => p.id), [myProjects]);
  const { tasks } = useAllTasks(needTasks ? taskProjects : []);
  useEffect(() => {
    if (needTasks) taskProjects.forEach((pid) => ensureTaskNumbers(pid, tasks.filter((t) => t.projectId === pid)));
  }, [needTasks, taskProjects, tasks]);

  const items = useMemo(() => {
    if (!state) return [];
    const q = state.query.toLowerCase();
    if (state.char === '#') {
      const num = (t) => String(t.github?.number ?? t.number);
      const rank = (t) => (q && num(t) === q ? 0 : t.status === 'done' ? 2 : 1);
      return tasks
        .filter((t) => taskTag(t) && (!q || num(t).startsWith(q) || t.title.toLowerCase().includes(q)))
        .sort((a, b) => rank(a) - rank(b) || (toDate(b.createdAt)?.getTime() ?? 0) - (toDate(a.createdAt)?.getTime() ?? 0))
        .slice(0, 7)
        .map((t) => ({ kind: 'task', id: `${t.projectId}/${t.id}`, label: taskTag(t, true), task: t }));
    }
    const people = users
      .filter((u) => u.id !== meId && (!q || u.displayName.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || u.displayName.toLowerCase().startsWith(q) || u.githubLogin?.toLowerCase().startsWith(q)))
      .slice(0, 5)
      .map((u) => ({ kind: 'user', id: u.id, label: u.displayName, user: u }));
    const projects = myProjects
      .filter((p) => !q || p.name.toLowerCase().split(/\s+/).some((w) => w.startsWith(q)) || p.name.toLowerCase().startsWith(q))
      .slice(0, 4)
      .map((p) => ({ kind: 'project', id: p.id, label: p.name, project: p }));
    return [...people, ...projects];
  }, [state, users, myProjects, tasks, meId]);

  const visible = !!state && items.length > 0 && dismissedAt !== state.from;
  const pick = (item) => state?.command({ id: item.id, label: item.label, kind: item.kind });

  // The editor's suggestion plugin reports here; the latest values are read through a ref.
  const live = useRef({});
  live.current = { visible, items, active, pick, state };
  useLayoutEffect(() => {
    bridge.open = (char, props) => {
      if (char === '#') setNeedTasks(true);
      const prev = live.current.state;
      if (prev?.from !== props.range.from || prev?.char !== char || prev?.query !== props.query) setActive(0);
      setState({ char, query: props.query, from: props.range.from, rect: props.clientRect?.(), command: props.command });
    };
    bridge.close = () => {
      setState(null);
      setDismissedAt(null);
    };
    bridge.keyDown = (event) => {
      const { visible: open, items: list, active: at, pick: choose, state: s } = live.current;
      if (!open) return false;
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        setActive((at + (event.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length);
        return true;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.isComposing) {
        choose(list[at] || list[0]);
        return true;
      }
      if (event.key === 'Escape') {
        setDismissedAt(s.from);
        return true;
      }
      return false;
    };
    return () => {
      bridge.open = bridge.close = bridge.keyDown = undefined;
    };
  }, [bridge]);

  useLayoutEffect(() => {
    if (!visible || !state.rect) {
      setPos(null);
      return;
    }
    const r = state.rect;
    const h = menu.current?.offsetHeight || 200;
    const below = window.innerHeight - r.bottom - 10;
    const top = below >= h || below >= r.top ? r.bottom + 6 : r.top - 6 - h;
    setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - MENU_WIDTH - 8)), top: Math.max(8, top) });
  }, [visible, state, items.length]);

  if (!visible) return null;
  const isTask = state.char === '#';
  const firstProject = items.findIndex((i) => i.kind === 'project');
  return createPortal(
    <div
      ref={menu}
      className="mention-menu note-mention-menu"
      role="listbox"
      aria-label={isTask ? 'Tag a task' : 'Tag a person or project'}
      style={{ width: MENU_WIDTH, left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      onMouseDown={(e) => e.preventDefault()}
    >
      {items.map((item, i) => (
        <div key={`${item.kind}:${item.id}`}>
          {i === 0 && (
            <div className="mention-head">
              {isTask ? <Hash size={12} /> : <AtSign size={12} />} {isTask ? 'Tasks' : item.kind === 'user' ? 'People' : 'Projects'}
            </div>
          )}
          {i > 0 && i === firstProject && (
            <div className="mention-head">
              <AtSign size={12} /> Projects
            </div>
          )}
          <button
            type="button"
            role="option"
            aria-selected={i === active}
            className={`mention-option ${i === active ? 'active' : ''}`}
            onPointerEnter={() => setActive(i)}
            onClick={() => pick(item)}
          >
            {item.kind === 'task' ? (
              <>
                <ColorDot color={TASK_STATUSES[item.task.status || 'todo'].color} />
                <span className="mention-tag">{item.label}</span>
                <span className="grow mention-title">{item.task.title}</span>
                <span className="muted small mention-project">{projectById[item.task.projectId]?.name}</span>
              </>
            ) : item.kind === 'user' ? (
              <>
                <Avatar user={item.user} size={22} status tip={false} />
                <span className="grow mention-title">{item.label}</span>
                {item.user.githubLogin && <span className="muted small">@{item.user.githubLogin}</span>}
              </>
            ) : (
              <>
                <ProjectIcon project={item.project} size={13} className="note-project-icon" />
                <span className="grow mention-title">{item.label}</span>
              </>
            )}
          </button>
        </div>
      ))}
    </div>,
    document.body,
  );
}
