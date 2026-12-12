import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { collection, deleteField, doc, orderBy, query, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { CalendarDays, Check, CheckSquare, ChevronRight, Eraser, Film, ListTodo, Plus, Rows3, SquareKanban, Trash2, UserX, X } from 'lucide-react';
import { callables, db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useQuerySnapshot } from '../hooks/useFirestore';
import { useCardDrag } from '../hooks/useCardDrag';
import { PRIORITIES, TASK_STATUSES } from '../lib/constants';
import { ensureTaskNumbers, taskTag } from '../lib/tasks';
import { formatDate, toDate } from '../lib/time';
import SearchInput from '../components/SearchInput';
import EmptyState, { CenterSpinner } from '../components/EmptyState';
import Avatar, { AvatarStack } from '../components/Avatar';
import Select, { ColorDot } from '../components/Select';
import Segmented from '../components/Segmented';
import { ConfirmModal } from '../components/Modal';
import { GitHubIcon } from '../components/Icons';
import TaskFormModal from './TaskFormModal';
import ClearTasksModal from './ClearTasksModal';

/** Fields for moving a task. Moving it by hand forgets that posting a video completed it. */
export function statusUpdate(status) {
  return { status, updatedAt: serverTimestamp(), completedAt: status === 'done' ? serverTimestamp() : null, autoDone: deleteField() };
}

/** Marks tasks that come from a GitHub issue; links to the issue unless `link` is false. */
export function GitHubChip({ task, link = true }) {
  const gh = task.github;
  if (!gh) return null;
  const label = `GitHub issue #${gh.number}${gh.state === 'closed' ? ' (closed)' : ''}`;
  const body = (
    <>
      <GitHubIcon size={11} /> #{gh.number}
    </>
  );
  return link ? (
    <a className="gh-chip" href={gh.url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} data-no-drag data-tip={`Open ${label} on GitHub`}>
      {body}
    </a>
  ) : (
    <span className="gh-chip" data-tip={label}>
      {body}
    </span>
  );
}

/** The task's #id, used to link it in chats. GitHub tasks show their issue number (GitHubChip) instead. */
export function TaskNumber({ task }) {
  return task.number && !task.github ? <span className="task-number">#{task.number}</span> : null;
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

function SelectBox({ on }) {
  return <span className={`pick-check task-check ${on ? 'on' : ''}`}>{on && <Check size={13} strokeWidth={3} />}</span>;
}

/** In select mode: picks (or unpicks) every task in one column / group. */
function ColumnPick({ tasks, picked, onPick, label }) {
  if (!tasks.length) return null;
  const all = tasks.every((t) => picked.has(t.id));
  return (
    <button
      type="button"
      className={`col-pick ${all ? 'on' : ''}`}
      onClick={(e) => {
        e.stopPropagation();
        onPick(tasks, !all);
      }}
      aria-pressed={all}
      data-tip={all ? `Unselect all in ${label}` : `Select all in ${label}`}
    >
      <SelectBox on={all} />
      <span>{all ? 'Unselect all' : 'Select all'}</span>
    </button>
  );
}

function TaskCardBody({ task, lookup, selecting, picked }) {
  return (
    <>
      <div className="task-title">
        {selecting && <SelectBox on={picked} />}
        {task.title}
      </div>
      {task.description && <p className="task-desc">{task.description}</p>}
      <div className="task-foot">
        <TaskNumber task={task} />
        <PriorityChip priority={task.priority} />
        <GitHubChip task={task} />
        <DueChip due={task.dueDate} done={task.status === 'done'} />
        {task.items?.length > 0 && (
          <span className="due" data-tip={`${task.items.length} linked ${task.items.length === 1 ? 'video' : 'videos'}`}>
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
function BoardView({ columns, dnd, canMove, open, lookup, selecting, picked, pickMany }) {
  return (
    <div className="board" data-drag-scroll>
      {Object.entries(TASK_STATUSES).map(([key, s]) => (
        <section key={key} className={`column ${dnd.over === key ? 'drop' : ''}`} data-drop-status={key} aria-label={s.label}>
          <header className="column-head">
            <span className="col-dot" style={{ background: s.color }} />
            <h3>{s.label}</h3>
            <span className="col-count">{columns[key].length}</span>
            {selecting && <ColumnPick tasks={columns[key]} picked={picked} onPick={pickMany} label={s.label} />}
          </header>
          <div className="column-body" data-drag-scroll>
            <AnimatePresence initial={false}>
              {columns[key].map((t) => (
                <motion.article
                  key={t.id}
                  layout
                  layoutId={`task-${t.id}`}
                  className={`task-card ${canMove(t) && !selecting ? 'movable' : ''} ${dnd.drag?.task.id === t.id ? 'dragging' : ''} ${picked.has(t.id) ? 'picked' : ''}`}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.97 }}
                  transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                  {...dnd.bind(t)}
                  onClick={() => !dnd.consumeDrag() && open(t)}
                  tabIndex={0}
                  onKeyDown={(e) => e.key === 'Enter' && open(t)}
                >
                  <TaskCardBody task={t} lookup={lookup} selecting={selecting} picked={picked.has(t.id)} />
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
function ListView({ columns, dnd, canMove, open, lookup, moveTo, selecting, picked, pickMany }) {
  const [collapsed, setCollapsed] = useState({});
  return (
    <div className="task-list" data-drag-scroll>
      {Object.entries(TASK_STATUSES).map(([key, s]) => {
        const isCollapsed = collapsed[key] && !dnd.drag;
        return (
          <section key={key} className={`task-group ${dnd.over === key ? 'drop' : ''}`} data-drop-status={key} aria-label={s.label}>
            <div className="task-group-bar">
              <button type="button" className="task-group-head" onClick={() => setCollapsed((c) => ({ ...c, [key]: !c[key] }))} aria-expanded={!isCollapsed}>
                <ChevronRight size={15} className={`group-caret ${isCollapsed ? '' : 'open'}`} />
                <span className="col-dot" style={{ background: s.color }} />
                <h3>{s.label}</h3>
                <span className="col-count">{columns[key].length}</span>
              </button>
              {selecting && <ColumnPick tasks={columns[key]} picked={picked} onPick={pickMany} label={s.label} />}
            </div>
            {!isCollapsed && (
              <div className="task-group-body">
                <AnimatePresence initial={false}>
                  {columns[key].map((t) => (
                    <motion.div
                      key={t.id}
                      layout
                      layoutId={`row-${t.id}`}
                      className={`task-row ${canMove(t) && !selecting ? 'movable' : ''} ${dnd.drag?.task.id === t.id ? 'dragging' : ''} ${picked.has(t.id) ? 'picked' : ''}`}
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
                        <div className="task-title">
                          {selecting && <SelectBox on={picked.has(t.id)} />}
                          {t.title}
                        </div>
                        {t.description && <p className="task-row-desc">{t.description}</p>}
                      </div>
                      <div className="task-row-meta">
                        <TaskNumber task={t} />
                        <PriorityChip priority={t.priority} />
                        <GitHubChip task={t} />
                        <DueChip due={t.dueDate} done={t.status === 'done'} />
                        <span className="task-row-people">{t.assignees?.length > 0 && <AvatarStack users={t.assignees.map(lookup)} max={3} size={22} />}</span>
                        <span className="task-row-status" data-no-drag onClick={(e) => e.stopPropagation()}>
                          {canMove(t) && !selecting ? (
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
  const [selecting, setSelecting] = useState(false);
  const [picked, setPicked] = useState(() => new Set());
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [busy, setBusy] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => ensureTaskNumbers(project.id, tasks), [project.id, tasks]);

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
      return [t.title, t.description, taskTag(t), ...(t.assignees || []).map((a) => lookup(a).displayName)].some((s) => s?.toLowerCase().includes(q));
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

  const dnd = useCardDrag({ canDrag: (t) => !selecting && canMove(t), onDrop: moveTo });

  // Selection: tap tasks to pick them, then move or delete them together from the bar below.
  const visibleTasks = useMemo(() => Object.values(columns).flat(), [columns]);
  const pickedTasks = tasks.filter((t) => picked.has(t.id));
  const movable = pickedTasks.filter(canMove);
  const togglePick = (t) =>
    setPicked((s) => {
      const next = new Set(s);
      if (next.has(t.id)) next.delete(t.id);
      else next.add(t.id);
      return next;
    });
  const pickMany = (list, on) =>
    setPicked((s) => {
      const next = new Set(s);
      list.forEach((t) => (on ? next.add(t.id) : next.delete(t.id)));
      return next;
    });
  const stopSelecting = () => {
    setSelecting(false);
    setPicked(new Set());
  };
  // Tasks deleted elsewhere drop out of the selection.
  useEffect(() => {
    setPicked((s) => {
      const ids = new Set(tasks.map((t) => t.id));
      const next = new Set([...s].filter((id) => ids.has(id)));
      return next.size === s.size ? s : next;
    });
  }, [tasks]);

  const moveSelected = async (status) => {
    const targets = movable.filter((t) => (t.status || 'todo') !== status);
    const skipped = pickedTasks.length - movable.length;
    try {
      for (let i = 0; i < targets.length; i += 400) {
        const batch = writeBatch(db);
        targets.slice(i, i + 400).forEach((t) => batch.update(doc(db, 'projects', project.id, 'tasks', t.id), statusUpdate(status)));
        await batch.commit();
      }
      toast.success(`Moved ${targets.length} ${targets.length === 1 ? 'task' : 'tasks'} to ${TASK_STATUSES[status].label}${skipped ? ` · ${skipped} not yours to move` : ''}`);
      stopSelecting();
    } catch (err) {
      toast.error(err);
    }
  };

  const deleteSelected = async () => {
    setBusy(true);
    try {
      const { data } = await callables.clearTasks({ projectId: project.id, taskIds: [...picked] });
      toast.success(`Deleted ${data.deleted} ${data.deleted === 1 ? 'task' : 'tasks'}`);
      setConfirmDelete(false);
      stopSelecting();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const open = (t) => (selecting ? togglePick(t) : navigate(`/projects/${project.id}/tasks/${t.id}`));
  const viewProps = { columns, dnd, canMove, open, lookup, moveTo, selecting, picked, pickMany };

  return (
    <div className="board-wrap">
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search tasks…" />
        <Segmented options={VIEW_OPTIONS} value={view} onChange={setView} size="sm" />
        {tasks.length > 0 && (
          <button className={`btn ${selecting ? 'btn-primary-soft' : 'btn-soft'}`} onClick={() => (selecting ? stopSelecting() : setSelecting(true))} aria-pressed={selecting} data-tip={selecting ? 'Stop selecting' : 'Select tasks to move or delete'}>
            <CheckSquare size={16} />
            <span className="hide-sm">{selecting ? 'Done' : 'Select'}</span>
          </button>
        )}
        {isManager && tasks.length > 0 && (
          <button className="btn btn-soft" onClick={() => setClearing(true)} data-tip="Clear tasks" aria-label="Clear tasks">
            <Eraser size={16} />
          </button>
        )}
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
            <TaskCardBody task={dnd.drag.task} lookup={lookup} selecting={false} picked={false} />
          </div>,
          document.body,
        )}

      <AnimatePresence>
        {selecting && (
          <motion.div
            className="select-bar"
            role="toolbar"
            aria-label="Selected tasks"
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 24 }}
            transition={{ type: 'spring', stiffness: 500, damping: 40 }}
          >
            <span className="select-count">
              <strong>{picked.size}</strong> selected
            </span>
            <button
              type="button"
              className="btn btn-ghost sm"
              onClick={() => setPicked((s) => (visibleTasks.every((t) => s.has(t.id)) ? new Set() : new Set(visibleTasks.map((t) => t.id))))}
            >
              {visibleTasks.length && visibleTasks.every((t) => picked.has(t.id)) ? 'Select none' : 'Select all'}
            </button>
            <span className="grow" />
            {picked.size > 0 && movable.length > 0 && (
              <Select variant="chip" label="Move to" defaultValue="__" value="__" align="end" ariaLabel="Move selected tasks to" onChange={moveSelected} options={statusOptions} />
            )}
            {picked.size > 0 && isManager && (
              <button type="button" className="btn btn-danger-ghost sm" onClick={() => setConfirmDelete(true)}>
                <Trash2 size={14} /> Delete
              </button>
            )}
            <button type="button" className="btn-icon sm" onClick={stopSelecting} aria-label="Cancel selection" data-tip="Cancel">
              <X size={16} />
            </button>
          </motion.div>
        )}
      </AnimatePresence>

      <ConfirmModal
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={deleteSelected}
        busy={busy}
        danger
        title={`Delete ${picked.size} ${picked.size === 1 ? 'task' : 'tasks'}?`}
        confirmLabel="Delete"
      >
        The selected tasks and their discussions are deleted permanently.
      </ConfirmModal>

      {isManager && <TaskFormModal open={creating} onClose={() => setCreating(false)} project={project} />}
      {isManager && <ClearTasksModal open={clearing} onClose={() => setClearing(false)} project={project} tasks={tasks} />}
    </div>
  );
}
