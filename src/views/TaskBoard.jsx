import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { collection, doc, orderBy, query, serverTimestamp, updateDoc } from 'firebase/firestore';
import { CalendarDays, ListTodo, Plus, UserX, X } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useQuerySnapshot } from '../hooks/useFirestore';
import { PRIORITIES, TASK_STATUSES } from '../lib/constants';
import { formatDate, toDate } from '../lib/time';
import SearchInput from '../components/SearchInput';
import EmptyState, { CenterSpinner } from '../components/EmptyState';
import Avatar, { AvatarStack } from '../components/Avatar';
import Select, { ColorDot } from '../components/Select';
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
  const [dragging, setDragging] = useState(null);
  const [dropTarget, setDropTarget] = useState(null);
  const [mobileColumn, setMobileColumn] = useState('todo');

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
    if (!task || task.status === status || !canMove(task)) return;
    try {
      await updateDoc(doc(db, 'projects', project.id, 'tasks', task.id), statusUpdate(status));
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <div className="board-wrap">
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search tasks…" />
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
      ) : (
        <>
          <div className="column-switch">
            {Object.entries(TASK_STATUSES).map(([key, s]) => (
              <button key={key} className={`col-tab ${mobileColumn === key ? 'active' : ''}`} onClick={() => setMobileColumn(key)}>
                <span className="col-dot" style={{ background: s.color }} />
                {s.label}
                <span className="col-count">{columns[key].length}</span>
              </button>
            ))}
          </div>
          <div className="board">
            {Object.entries(TASK_STATUSES).map(([key, s]) => (
              <section
                key={key}
                className={`column ${dropTarget === key ? 'drop' : ''} ${mobileColumn === key ? 'mobile-active' : ''}`}
                onDragOver={(e) => {
                  if (!dragging) return;
                  e.preventDefault();
                  setDropTarget(key);
                }}
                onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget) && setDropTarget(null)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDropTarget(null);
                  moveTo(dragging, key);
                  setDragging(null);
                }}
              >
                <header className="column-head">
                  <span className="col-dot" style={{ background: s.color }} />
                  <h3>{s.label}</h3>
                  <span className="col-count">{columns[key].length}</span>
                </header>
                <div className="column-body">
                  <AnimatePresence initial={false}>
                    {columns[key].map((t) => (
                      <motion.article
                        key={t.id}
                        layout
                        layoutId={`task-${t.id}`}
                        className={`task-card ${dragging?.id === t.id ? 'dragging' : ''}`}
                        initial={{ opacity: 0, y: 6 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, scale: 0.97 }}
                        transition={{ type: 'spring', stiffness: 500, damping: 40 }}
                        draggable={canMove(t)}
                        onDragStart={(e) => {
                          e.dataTransfer.effectAllowed = 'move';
                          setDragging(t);
                        }}
                        onDragEnd={() => {
                          setDragging(null);
                          setDropTarget(null);
                        }}
                        onClick={() => navigate(`/projects/${project.id}/tasks/${t.id}`)}
                        tabIndex={0}
                        onKeyDown={(e) => e.key === 'Enter' && navigate(`/projects/${project.id}/tasks/${t.id}`)}
                      >
                        <div className="task-title">{t.title}</div>
                        {t.description && <p className="task-desc">{t.description}</p>}
                        <div className="task-foot">
                          <PriorityChip priority={t.priority} />
                          <DueChip due={t.dueDate} done={t.status === 'done'} />
                          <span className="grow" />
                          {t.assignees?.length > 0 && <AvatarStack users={t.assignees.map(lookup)} max={3} size={22} />}
                        </div>
                      </motion.article>
                    ))}
                  </AnimatePresence>
                  {columns[key].length === 0 && <div className="column-empty">Nothing here</div>}
                </div>
              </section>
            ))}
          </div>
        </>
      )}

      {isManager && <TaskFormModal open={creating} onClose={() => setCreating(false)} project={project} />}
    </div>
  );
}
