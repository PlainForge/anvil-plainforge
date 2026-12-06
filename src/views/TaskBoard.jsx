import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { collection, doc, orderBy, query, serverTimestamp, updateDoc } from 'firebase/firestore';
import { CalendarDays, ChevronRight, Film, ListTodo, Plus, Rows3, SquareKanban, UserX, X } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useQuerySnapshot } from '../hooks/useFirestore';
import { useCardDrag } from '../hooks/useCardDrag';
import { PRIORITIES, TASK_STATUSES } from '../lib/constants';
import { formatDate, toDate } from '../lib/time';
import SearchInput from '../components/SearchInput';
import EmptyState, { CenterSpinner } from '../components/EmptyState';
import Avatar, { AvatarStack } from '../components/Avatar';
import Select, { ColorDot } from '../components/Select';
import Segmented from '../components/Segmented';
import TaskFormModal from './TaskFormModal';

export function statusUpdate(status) {
  return { status, updatedAt: serverTimestamp(), completedAt: status === 'done' ? serverTimestamp() : null };
}

export const priorityOptions = Object.entries(PRIORITIES)
  .sort((a, b) => b[1].weight - a[1].weight)
  .map(([value, p]) => ({ value, label: p.label, icon: <ColorDot color={p.color} /> }));

export function PriorityChip({ priority }) {
  if (!priority || priority === 'medium') return null;
  return <span className={`priority prio-${priority}`}>{PRIORITIES[priority]?.label}</span>;
}

export function DueChip({ due, done }) {
  if (!due) return null;
  const d = toDate(due);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const overdue = !done && d < today;
  return (
    <span className={`due ${overdue ? 'overdue' : ''}`}>
      <CalendarDays size={12} /> {formatDate(d)}
    </span>
  );
}

export const statusOptions = Object.entries(TASK_STATUSES).map(([value, st]) => ({ value, label: st.label, icon: <ColorDot color={st.color} /> }));

const VIEW_KEY = 'anvil.taskView';
const VIEW_OPTIONS = [
  { value: 'board', label: 'Board', icon: SquareKanban },
  { value: 'list', label: 'List', icon: Rows3 },
];

function useStoredView() {
  const [view, setView] = useState(() => {
    try {
      return localStorage.getItem(VIEW_KEY) === 'list' ? 'list' : 'board';
    } catch {
      return 'board';
    }
  });
  const set = (v) => {
    setView(v);
    try {
      localStorage.setItem(VIEW_KEY, v);
    } catch {
      /* storage unavailable */
    }
  };
  return [view, set];
}

function TaskCardBody({ task, lookup }) {
  return (
    <>
      <div className="task-title">{task.title}</div>
      {task.description && <p className="task-desc">{task.description}</p>}
      <div className="task-foot">
        <PriorityChip priority={task.priority} />
        <DueChip due={task.dueDate} done={task.status === 'done'} />
        {task.items?.length > 0 && (
          <span className="due" title={`${task.items.length} linked ${task.items.length === 1 ? 'video' : 'videos'}`}>
            <Film size={12} /> {task.items.length}
          </span>
        )}
        <span className="grow" />
        {task.assignees?.length > 0 && <AvatarStack users={task.assignees.map(lookup)} max={3} size={22} />}
      </div>
    </>
  );
}

/** Kanban: one column per status; drag a card to another column to change its status. */
function BoardView({ columns, dnd, canMove, open, lookup }) {
  return (
    <div className="board" data-drag-scroll>
      {Object.entries(TASK_STATUSES).map(([key, s]) => (
        <section key={key} className={`column ${dnd.over === key ? 'drop' : ''}`} data-drop-status={key} aria-label={s.label}>
          <header className="column-head">
            <span className="col-dot" style={{ background: s.color }} />
            <h3>{s.label}</h3>
            <span className="col-count">{columns[key].length}</span>
          </header>
          <div className="column-body" data-drag-scroll>
            <AnimatePresence initial={false}>
              {columns[key].map((t) => (
                <motion.article
                  key={t.id}
                  layout
                  layoutId={`task-${t.id}`}
                  className={`task-card ${canMove(t) ? 'movable' : ''} ${dnd.drag?.task.id === t.id ? 'dragging' : ''}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                  {...dnd.bind(t)}
                  onClick={() => !dnd.consumeDrag() && open(t)}
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && open(t)}
                >
                  <TaskCardBody task={t} lookup={lookup} />
                </motion.article>
              ))}
            </AnimatePresence>
            {columns[key].length === 0 && <div className="column-empty">{dnd.drag ? 'Drop here' : 'Nothing here'}</div>}
          </div>
        </section>
      ))}
    </div>
  );
}

/** Rows grouped by status. Rows can be dragged between groups, or moved with the status menu. */
function ListView({ columns, dnd, canMove, open, lookup, moveTo }) {
  const [collapsed, setCollapsed] = useState({});
  return (
    <div className="task-list" data-drag-scroll>
      {Object.entries(TASK_STATUSES).map(([key, s]) => {
        const isCollapsed = collapsed[key] && !dnd.drag;
        return (
          <section key={key} className={`task-group ${dnd.over === key ? 'drop' : ''}`} data-drop-status={key} aria-label={s.label}>
            <button type="button" className="task-group-head" onClick={() => setCollapsed((c) => ({ ...c, [key]: !c[key] }))} aria-expanded={!isCollapsed}>
              <ChevronRight size={15} className={`group-caret ${isCollapsed ? '' : 'open'}`} />
              <span className="col-dot" style={{ background: s.color }} />
              <h3>{s.label}</h3>
              <span className="col-count">{columns[key].length}</span>
            </button>
            {!isCollapsed && (
              <div className="task-group-body">
                <AnimatePresence initial={false}>
                  {columns[key].map((t) => (
                    <motion.div
                      key={t.id}
                      layout
                      layoutId={`row-${t.id}`}
                      className={`task-row ${canMove(t) ? 'movable' : ''} ${dnd.drag?.task.id === t.id ? 'dragging' : ''}`}
                      initial={{ opacity: 0 }}
                      animate={{ opacity: 1 }}
                      exit={{ opacity: 0 }}
                      transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                      {...dnd.bind(t)}
                      onClick={() => !dnd.consumeDrag() && open(t)}
                      tabIndex={0}
                      role="link"
                      onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && open(t)}
                    >
                      <div className="task-row-main">
                        <div className="task-title">{t.title}</div>
                        {t.description && <p className="task-row-desc">{t.description}</p>}
                      </div>
                      <div className="task-row-meta">
                        <PriorityChip priority={t.priority} />
                        <DueChip due={t.dueDate} done={t.status === 'done'} />
                        <span className="task-row-people">{t.assignees?.length > 0 && <AvatarStack users={t.assignees.map(lookup)} max={3} size={22} />}</span>
                        <span className="task-row-status" data-no-drag onClick={(e) => e.stopPropagation()}>
                          {canMove(t) ? (
                            <Select variant="chip" align="end" ariaLabel="Status" value={t.status || 'todo'} onChange={(v) => moveTo(t, v)} options={statusOptions} />
                          ) : (
                            <span className="status-pill">
                              <ColorDot color={s.color} /> {s.label}
                            </span>
                          )}
                        </span>
                      </div>
                    </motion.div>
                  ))}
                </AnimatePresence>
                {columns[key].length === 0 && <div className="column-empty">{dnd.drag ? 'Drop here' : 'Nothing here'}</div>}
              </div>
            )}
          </section>
        );
      })}
    </div>
  );
}

export default function TaskBoard({ project }) {
  const { user } = useAuth();
  const { isManager, usersById } = useData();
  const lookup = useUserLookup();
  const toast = useToast();
  const navigate = useNavigate();
  const { data: tasks, loading } = useQuerySnapshot(
    () => query(collection(db, 'projects', project.id, 'tasks'), orderBy('createdAt', 'desc')),
    [project.id],
  );
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ assignee: 'all', priority: 'all' });
  const [creating, setCreating] = useState(false);
  const [view, setView] = useStoredView();

  // Everyone who can be filtered on: project members plus anyone already assigned (e.g. co-owners).
  const assigneeUsers = useMemo(() => {
    const ids = new Set([...(project.members || []), ...tasks.flatMap((t) => t.assignees || [])]);
    return [...ids]
      .map((id) => usersById[id])
      .filter((u) => u && !u.removed)
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }, [project.members, tasks, usersById]);
  const activeFilterCount = Object.values(filters).filter((v) => v !== 'all').length;

  const columns = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = tasks.filter((t) => {
      if (filters.assignee === 'me' && !t.assignees?.includes(user.uid)) return false;
      if (filters.assignee === 'none' && t.assignees?.length) return false;
      if (!['all', 'me', 'none'].includes(filters.assignee) && !t.assignees?.includes(filters.assignee)) return false;
      if (filters.priority !== 'all' && (t.priority || 'medium') !== filters.priority) return false;
      if (!q) return true;
      return [t.title, t.description, ...(t.assignees || []).map((a) => lookup(a).displayName)].some((s) => s?.toLowerCase().includes(q));
    });
    const sorted = [...filtered].sort(
      (a, b) => (PRIORITIES[b.priority || 'medium'].weight - PRIORITIES[a.priority || 'medium'].weight) || (a.dueDate || '9999').localeCompare(b.dueDate || '9999'),
    );
    return Object.fromEntries(Object.keys(TASK_STATUSES).map((s) => [s, sorted.filter((t) => (t.status || 'todo') === s)]));
  }, [tasks, search, filters, user.uid, lookup]);

  const shownCount = Object.values(columns).reduce((n, list) => n + list.length, 0);

  const canMove = (t) => isManager || t.assignees?.includes(user.uid);

  const moveTo = async (task, status) => {
    if (!task || (task.status || 'todo') === status || !canMove(task)) return;
    try {
      await updateDoc(doc(db, 'projects', project.id, 'tasks', task.id), statusUpdate(status));
    } catch (err) {
      toast.error(err);
    }
  };

  const dnd = useCardDrag({ canDrag: canMove, onDrop: moveTo });
  const open = (t) => navigate(`/projects/${project.id}/tasks/${t.id}`);
  const viewProps = { columns, dnd, canMove, open, lookup, moveTo };

  return (
    <div className="board-wrap">
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search tasks…" />
        <Segmented options={VIEW_OPTIONS} value={view} onChange={setView} size="sm" />
        {isManager && (
          <button className="btn btn-primary" onClick={() => setCreating(true)}>
            <Plus size={16} />
            <span className="hide-sm">New task</span>
          </button>
        )}
      </div>

      <div className="filter-chips">
        <Select
          variant="chip"
          label="Assignee"
          defaultValue="all"
          value={filters.assignee}
          onChange={(assignee) => setFilters((f) => ({ ...f, assignee }))}
          options={[
            { value: 'all', label: 'Anyone' },
            { value: 'me', label: 'Assigned to me', icon: <Avatar user={lookup(user.uid)} size={18} /> },
            { value: 'none', label: 'Unassigned', icon: <UserX size={15} /> },
            ...(assigneeUsers.length ? [{ divider: true }] : []),
            ...assigneeUsers.map((u) => ({ value: u.id, label: u.displayName, icon: <Avatar user={u} size={18} /> })),
          ]}
        />
        <Select
          variant="chip"
          label="Priority"
          defaultValue="all"
          value={filters.priority}
          onChange={(priority) => setFilters((f) => ({ ...f, priority }))}
          options={[{ value: 'all', label: 'Any priority' }, { divider: true }, ...priorityOptions]}
        />
        <AnimatePresence initial={false}>
          {activeFilterCount > 0 && (
            <motion.button
              className="chip-clear"
              onClick={() => setFilters({ assignee: 'all', priority: 'all' })}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.15 }}
            >
              <X size={13} strokeWidth={2.5} /> Clear
            </motion.button>
          )}
        </AnimatePresence>
        <span className="chips-spacer" />
        <span className="result-count">
          {shownCount} {shownCount === 1 ? 'task' : 'tasks'}
        </span>
      </div>

      {loading ? (
        <CenterSpinner />
      ) : tasks.length === 0 ? (
        <EmptyState
          icon={<ListTodo size={30} />}
          title="No tasks yet"
          action={
            isManager && (
              <button className="btn btn-primary" onClick={() => setCreating(true)}>
                <Plus size={16} /> Create the first task
              </button>
            )
          }
        >
          {isManager ? 'Create tasks and assign them to people in this project.' : 'Managers will add tasks here.'}
        </EmptyState>
      ) : view === 'list' ? (
        <ListView {...viewProps} />
      ) : (
        <BoardView {...viewProps} />
      )}

      {dnd.drag &&
        createPortal(
          <div className="task-card drag-ghost" style={{ width: dnd.drag.width, transform: `translate(${dnd.drag.x - dnd.drag.offX}px, ${dnd.drag.y - dnd.drag.offY}px) rotate(2deg)` }}>
            <TaskCardBody task={dnd.drag.task} lookup={lookup} />
          </div>,
          document.body,
        )}

      {isManager && <TaskFormModal open={creating} onClose={() => setCreating(false)} project={project} />}
    </div>
  );
}
