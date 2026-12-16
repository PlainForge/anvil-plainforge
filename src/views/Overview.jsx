import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Bell, BookmarkMinus, Bookmark, CalendarDays, ChevronLeft, ChevronRight, FolderKanban, UserRound, Users, Wifi, X } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useAllTasks } from '../hooks/useAllTasks';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { TASK_STATUSES, projectHas } from '../lib/constants';
import { toDate } from '../lib/time';
import ViewHeader from '../components/ViewHeader';
import { AvatarStack } from '../components/Avatar';
import SearchInput from '../components/SearchInput';
import Select, { ColorDot } from '../components/Select';
import { NotificationActions, NotificationList } from '../components/Notifications';
import { Spinner } from '../components/EmptyState';
import { DueChip, GitHubChip, TaskNumber } from './TaskBoard';
import { taskTag } from '../lib/tasks';
import { projectIconOf, projectTint } from '../lib/projectLook';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const startOfMonth = (d) => new Date(d.getFullYear(), d.getMonth(), 1);

/** The 6×7 grid of days shown for a month, starting on Monday. */
function monthGrid(month) {
  const first = startOfMonth(month);
  const offset = (first.getDay() + 6) % 7;
  const start = new Date(first.getFullYear(), first.getMonth(), 1 - offset);
  return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
}

function StatCard({ icon: Icon, label, value, users, to }) {
  const inner = (
    <>
      <span className="stat-icon">
        <Icon size={18} />
      </span>
      <span className="stat-text">
        <strong>{value}</strong>
        <span>{label}</span>
      </span>
      {users?.length > 0 && <AvatarStack users={users} max={3} size={28} />}
    </>
  );
  return to ? (
    <Link to={to} className="stat-card">
      {inner}
    </Link>
  ) : (
    <div className="stat-card">{inner}</div>
  );
}

function TaskCalendar({ tasks, projectById, loading }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const compact = useMediaQuery('(max-width: 900px)');
  const [month, setMonth] = useState(() => startOfMonth(new Date()));
  const [selected, setSelected] = useState(() => iso(new Date()));
  const [filters, setFilters] = useState({ project: 'all', who: 'all', status: 'open' });
  const today = iso(new Date());

  const projectOptions = useMemo(() => {
    const ids = [...new Set(tasks.map((t) => t.projectId))];
    return ids
      .map((id) => projectById[id])
      .filter(Boolean)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((p) => {
        const Icon = projectIconOf(p);
        return { value: p.id, label: p.name, icon: Icon ? <Icon size={15} /> : null };
      });
  }, [tasks, projectById]);

  // Only tasks with a due date appear on the calendar.
  const byDay = useMemo(() => {
    const map = {};
    for (const t of tasks) {
      if (!t.dueDate) continue;
      if (filters.project !== 'all' && t.projectId !== filters.project) continue;
      if (filters.who === 'mine' && !t.assignees?.includes(user.uid)) continue;
      const status = t.status || 'todo';
      if (filters.status === 'open' && status === 'done') continue;
      if (!['all', 'open'].includes(filters.status) && status !== filters.status) continue;
      (map[t.dueDate] ||= []).push(t);
    }
    Object.values(map).forEach((list) => list.sort((a, b) => Number(a.status === 'done') - Number(b.status === 'done') || a.title.localeCompare(b.title)));
    return map;
  }, [tasks, filters, user.uid]);

  const days = monthGrid(month);
  const activeFilters = Object.entries(filters).filter(([k, v]) => v !== (k === 'status' ? 'open' : 'all')).length;
  const selectedTasks = byDay[selected] || [];
  const shift = (n) => setMonth((m) => new Date(m.getFullYear(), m.getMonth() + n, 1));
  const goToday = () => {
    setMonth(startOfMonth(new Date()));
    setSelected(today);
  };
  const open = (t) => navigate(`/projects/${t.projectId}/tasks/${t.id}`);
  const chipStatus = (t) => (t.status === 'done' ? 'done' : t.dueDate < today ? 'overdue' : '');

  return (
    <section className="ov-card calendar-card">
      <div className="ov-card-head">
        <h3>
          <CalendarDays size={16} /> {month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}
        </h3>
        <span className="cal-nav">
          <button type="button" className="btn btn-ghost sm" onClick={goToday}>
            Today
          </button>
          <button type="button" className="btn-icon sm" onClick={() => shift(-1)} aria-label="Previous month" data-tip="Previous month">
            <ChevronLeft size={17} />
          </button>
          <button type="button" className="btn-icon sm" onClick={() => shift(1)} aria-label="Next month" data-tip="Next month">
            <ChevronRight size={17} />
          </button>
        </span>
      </div>

      <div className="filter-chips cal-filters">
        <Select
          variant="chip"
          label="Project"
          defaultValue="all"
          value={filters.project}
          onChange={(project) => setFilters((f) => ({ ...f, project }))}
          options={[{ value: 'all', label: 'All projects' }, ...(projectOptions.length ? [{ divider: true }] : []), ...projectOptions]}
        />
        <Select
          variant="chip"
          label="Assignee"
          defaultValue="all"
          value={filters.who}
          onChange={(who) => setFilters((f) => ({ ...f, who }))}
          options={[
            { value: 'all', label: 'Anyone' },
            { value: 'mine', label: 'Assigned to me', icon: <UserRound size={15} /> },
          ]}
        />
        <Select
          variant="chip"
          label="Status"
          defaultValue="open"
          value={filters.status}
          onChange={(status) => setFilters((f) => ({ ...f, status }))}
          options={[
            { value: 'open', label: 'Not completed' },
            { value: 'all', label: 'Any status' },
            { divider: true },
            ...Object.entries(TASK_STATUSES).map(([value, s]) => ({ value, label: s.label, icon: <ColorDot color={s.color} /> })),
          ]}
        />
        <AnimatePresence initial={false}>
          {activeFilters > 0 && (
            <motion.button
              className="chip-clear"
              onClick={() => setFilters({ project: 'all', who: 'all', status: 'open' })}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.15 }}
            >
              <X size={13} strokeWidth={2.5} /> Clear
            </motion.button>
          )}
        </AnimatePresence>
        {loading && <Spinner size={16} />}
      </div>

      <div className={`cal ${compact ? 'compact' : ''}`}>
        {WEEKDAYS.map((d) => (
          <div key={d} className="cal-weekday">
            {compact ? d[0] : d}
          </div>
        ))}
        {days.map((d) => {
          const key = iso(d);
          const list = byDay[key] || [];
          const outside = d.getMonth() !== month.getMonth();
          const shown = list.slice(0, 3);
          return (
            <div
              key={key}
              role="button"
              tabIndex={0}
              className={`cal-day ${outside ? 'outside' : ''} ${key === today ? 'today' : ''} ${key === selected ? 'selected' : ''} ${list.length ? 'has-tasks' : ''}`}
              onClick={() => setSelected(key)}
              onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setSelected(key))}
              aria-label={`${d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}, ${list.length} ${list.length === 1 ? 'task' : 'tasks'}`}
            >
              <span className="cal-num">{d.getDate()}</span>
              {compact ? (
                list.length > 0 && (
                  <span className="cal-dots">
                    {list.slice(0, 4).map((t) => (
                      <span key={`${t.projectId}/${t.id}`} className={`cal-dot ${projectTint(projectById[t.projectId]).className} ${chipStatus(t)}`} style={projectTint(projectById[t.projectId]).style} />
                    ))}
                  </span>
                )
              ) : (
                <span className="cal-chips">
                  {shown.map((t) => (
                    <button
                      type="button"
                      key={`${t.projectId}/${t.id}`}
                      className={`cal-chip ${projectTint(projectById[t.projectId]).className} ${chipStatus(t)}`}
                      style={projectTint(projectById[t.projectId]).style}
                      onClick={(e) => {
                        e.stopPropagation();
                        open(t);
                      }}
                      data-tip={`${t.title} · ${projectById[t.projectId]?.name || ''}`}
                    >
                      {t.title}
                    </button>
                  ))}
                  {list.length > shown.length && <span className="cal-more">+{list.length - shown.length} more</span>}
                </span>
              )}
            </div>
          );
        })}
      </div>

      <div className="cal-agenda">
        <div className="cal-agenda-head">
          {toDate(selected)?.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}
          <span className="count-pill">{selectedTasks.length}</span>
        </div>
        {selectedTasks.length === 0 ? (
          <p className="muted small">No tasks due this day.</p>
        ) : (
          <div className="ov-task-list">
            {selectedTasks.map((t) => (
              <OverviewTaskRow key={`${t.projectId}/${t.id}`} task={t} project={projectById[t.projectId]} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function OverviewTaskRow({ task, project, action }) {
  const s = TASK_STATUSES[task.status || 'todo'];
  const Icon = project ? projectIconOf(project) : null;
  return (
    <div className="ov-task">
      <Link to={`/projects/${task.projectId}/tasks/${task.id}`} className="ov-task-main">
        <ColorDot color={s.color} />
        <span className="ov-task-text">
          <span className="ov-task-title">{task.title}</span>
          <span className="ov-task-meta">
            {Icon && <Icon size={12} />} {project?.name} · {s.label}
          </span>
        </span>
        <TaskNumber task={task} />
        <GitHubChip task={task} link={false} />
        <DueChip due={task.dueDate} done={task.status === 'done'} />
      </Link>
      {action}
    </div>
  );
}

function TrackedTasks({ tasks, projectById, loading }) {
  const { tracked, setTracked } = useData();
  const [search, setSearch] = useState('');
  const byKey = useMemo(() => Object.fromEntries(tasks.map((t) => [`${t.projectId}/${t.id}`, t])), [tasks]);
  // Tasks that were deleted (or that you lost access to) quietly drop out.
  const list = tracked.map((k) => byKey[k]).filter(Boolean);
  const q = search.trim().toLowerCase();
  const shown = q ? list.filter((t) => [t.title, t.description, taskTag(t), projectById[t.projectId]?.name].some((s) => s?.toLowerCase().includes(q))) : list;

  return (
    <section className="ov-card tracked-card">
      <div className="ov-card-head">
        <h3>
          <Bookmark size={16} /> Tracked tasks <span className="count-pill">{list.length}</span>
        </h3>
      </div>
      {list.length > 0 && <SearchInput value={search} onChange={setSearch} placeholder="Search tracked tasks…" />}
      {loading && !list.length ? (
        <div className="notif-empty">
          <Spinner size={18} />
        </div>
      ) : list.length === 0 ? (
        <p className="muted small">Open a task from a task board and press Track to follow it here, with or without a due date.</p>
      ) : shown.length === 0 ? (
        <p className="muted small">No tracked tasks match “{search}”.</p>
      ) : (
        <div className="ov-task-list">
          {shown.map((t) => (
            <OverviewTaskRow
              key={`${t.projectId}/${t.id}`}
              task={t}
              project={projectById[t.projectId]}
              action={
                <button type="button" className="btn-icon sm" onClick={() => setTracked(t.projectId, t.id, false)} aria-label={`Stop tracking ${t.title}`} data-tip="Stop tracking">
                  <BookmarkMinus size={15} />
                </button>
              }
            />
          ))}
        </div>
      )}
    </section>
  );
}

export default function Overview() {
  const { profile } = useAuth();
  const { myProjects, users, projectById, notifications, unreadCount } = useData();
  const taskProjects = useMemo(() => myProjects.filter((p) => projectHas(p, 'tasks')).map((p) => p.id), [myProjects]);
  const { tasks, loading } = useAllTasks(taskProjects);
  const online = users.filter((u) => u.isOnline);

  return (
    <div className="view">
      <ViewHeader title="Overview" subtitle={`Welcome back, ${profile.displayName.split(' ')[0]}`} />
      <div className="scroll-area">
        <div className="overview">
          <div className="stat-row">
            <StatCard icon={FolderKanban} label={myProjects.length === 1 ? 'project you’re in' : 'projects you’re in'} value={myProjects.length} />
            <StatCard icon={Users} label={users.length === 1 ? 'member' : 'members'} value={users.length} users={users} />
            <StatCard icon={Wifi} label="online now" value={online.length} users={online} />
          </div>

          <div className="ov-grid">
            <TaskCalendar tasks={tasks} projectById={projectById} loading={loading} />
            <div className="ov-side">
              <section className="ov-card notif-card" id="notifications">
                <div className="ov-card-head">
                  <h3>
                    <Bell size={16} /> Notifications {unreadCount > 0 && <span className="count-pill accent">{unreadCount} new</span>}
                  </h3>
                  <NotificationActions items={notifications} />
                </div>
                <NotificationList items={notifications} emptyText="No notifications. You’ll see it here when someone tags you or messages you." />
              </section>
              <TrackedTasks tasks={tasks} projectById={projectById} loading={loading} />
            </div>
          </div>
          <p className="muted small ov-foot">The calendar shows tasks with a due date from every project you’re in. Tasks without one can be tracked instead.</p>
        </div>
      </div>
    </div>
  );
}
