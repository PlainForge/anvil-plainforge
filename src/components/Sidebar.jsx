import { useMemo, useRef, useState } from 'react';
import { NavLink } from 'react-router';
import { motion } from 'motion/react';
import { Bell, FolderPlus, LayoutDashboard, NotebookPen, PanelLeftClose, PanelLeftOpen, Plus, Settings } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { callables } from '../firebase';
import { projectHas } from '../lib/constants';
import { projectColorOf } from '../lib/projectLook';
import { useAllTasks } from '../hooks/useAllTasks';
import ProjectIcon from './ProjectIcon';
import ProjectHoverCard from './ProjectHoverCard';
import { projectPeople } from './ProjectMembers';
import { roleLabel } from '../lib/roles';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useStoredToggle } from '../hooks/useStoredToggle';
import Avatar from './Avatar';
import RoleBadge from './RoleBadge';
import { AnvilMark } from './Icons';
import CreateProjectModal from './CreateProjectModal';
import { NotificationsButton } from './Notifications';

const RUNS_FRESH_MS = 15000;

/** Hover cards for the projects list: the tasks of every project load on the first hover only. */
function useProjectHover(projects) {
  const [hover, setHover] = useState(null); // { id, rect }
  const [wantTasks, setWantTasks] = useState(false);
  const [actions, setActions] = useState({}); // projectId → { at, runs }
  const timer = useRef(null);
  const taskIds = useMemo(() => (wantTasks ? projects.filter((p) => projectHas(p, 'tasks')).map((p) => p.id) : []), [wantTasks, projects]);
  const { tasks, loading } = useAllTasks(taskIds);
  const counts = useMemo(() => {
    const out = {};
    for (const t of tasks) {
      const c = (out[t.projectId] ||= { todo: 0, inprogress: 0, done: 0 });
      c[t.status || 'todo'] = (c[t.status || 'todo'] || 0) + 1;
    }
    return out;
  }, [tasks]);

  const show = (p, el) => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      setWantTasks(true);
      setHover({ id: p.id, rect: el.getBoundingClientRect() });
      const cached = actions[p.id];
      if ((p.repoFullName || p.repo) && (!cached || Date.now() - cached.at > RUNS_FRESH_MS)) {
        callables
          .runningActions({ projectId: p.id })
          .then(({ data }) => setActions((a) => ({ ...a, [p.id]: { at: Date.now(), runs: data.runs || [] } })))
          .catch(() => setActions((a) => ({ ...a, [p.id]: { at: Date.now(), runs: [] } })));
      }
    }, 120);
  };
  const hide = () => {
    clearTimeout(timer.current);
    setHover(null);
  };
  const bind = (p) => ({
    onPointerEnter: (e) => e.pointerType !== 'touch' && show(p, e.currentTarget),
    onPointerLeave: hide,
    onFocus: (e) => e.currentTarget.matches(':focus-visible') && show(p, e.currentTarget),
    onBlur: hide,
    onClick: hide,
  });
  const countsFor = (pid) => (loading && !counts[pid] ? null : counts[pid] || { todo: 0, inprogress: 0, done: 0 });
  return { hover, bind, countsFor, actions };
}

const listItem = {
  hidden: { opacity: 0, x: -8 },
  show: (i) => ({ opacity: 1, x: 0, transition: { delay: Math.min(i, 12) * 0.025, duration: 0.2 } }),
};

export default function Sidebar() {
  const { profile } = useAuth();
  const { myProjects, users, isManager, isOwner, pendingLeaveRequests, loading, notifications } = useData();
  const hoverCard = useProjectHover(myProjects);
  const hovered = hoverCard.hover && myProjects.find((p) => p.id === hoverCard.hover.id);
  // Unread notifications per project, from their links (/projects/{id}/…).
  const unreadBy = useMemo(() => {
    const out = {};
    for (const n of notifications) {
      const pid = !n.read && n.link?.match(/^\/projects\/([^/?#]+)/)?.[1];
      if (pid) out[pid] = (out[pid] || 0) + 1;
    }
    return out;
  }, [notifications]);
  const [creating, setCreating] = useState(false);
  const onlineCount = users.filter((u) => u.isOnline).length;
  // Collapsing only applies on wider screens; on phones the sidebar is its own screen.
  const [collapsedPref, setCollapsed] = useStoredToggle('apf-sidebar-collapsed', false);
  const wide = useMediaQuery('(min-width: 769px)');
  const collapsed = wide && collapsedPref;
  // Collapsed, only icons show: their names appear as tooltips to the right.
  const tip = (text) => (collapsed ? { 'data-tip': text, 'data-tip-pos': 'right' } : {});

  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
      <div className="sidebar-brand">
        <button className="brand-mark" onClick={() => collapsed && setCollapsed(false)} tabIndex={collapsed ? 0 : -1} aria-label={collapsed ? 'Expand sidebar' : undefined} {...tip('Expand sidebar')}>
          <AnvilMark size={30} />
          {collapsed && (
            <span className="brand-expand">
              <PanelLeftOpen size={16} />
            </span>
          )}
        </button>
        <div className="brand-text">
          <div className="brand-name">Anvil</div>
          <div className="brand-sub">PlainForge organization</div>
        </div>
        {wide && !collapsed && (
          <button className="btn-icon sm collapse-btn" onClick={() => setCollapsed(true)} aria-label="Collapse sidebar" data-tip="Collapse sidebar">
            <PanelLeftClose size={17} />
          </button>
        )}
      </div>

      <nav className="side-section side-nav">
        <NavLink to="/overview" className="side-item" {...tip('Overview')}>
          <span className="side-icon type-overview">
            <LayoutDashboard size={16} />
          </span>
          <span className="side-label">Overview</span>
        </NavLink>
        <NavLink to="/notes" className="side-item" {...tip('Notes')}>
          <span className="side-icon type-notes">
            <NotebookPen size={16} />
          </span>
          <span className="side-label">Notes</span>
        </NavLink>
      </nav>

      <section className="side-section side-projects">
        <div className="side-heading">
          <span className="side-heading-text">Projects</span>
          {isManager && (
            <button className="btn-icon sm" onClick={() => setCreating(true)} data-tip="Create project" aria-label="Create project">
              <Plus size={16} />
            </button>
          )}
        </div>
        <nav className="side-list">
          {isManager && (
            <button className="side-item create-item" onClick={() => setCreating(true)} {...tip('Create project')}>
              <span className="side-icon dashed">
                <FolderPlus size={16} />
              </span>
              <span className="side-label">Create project</span>
            </button>
          )}
          {!loading && myProjects.length === 0 && (
            <p className="side-empty">{isManager ? 'No projects yet.' : 'You have not been added to any projects yet.'}</p>
          )}
          {myProjects.map((p, i) => {
            const color = projectColorOf(p);
            const unread = unreadBy[p.id] || 0;
            return (
              <motion.div key={p.id} custom={i} variants={listItem} initial="hidden" animate="show">
                <NavLink
                  to={`/projects/${p.id}`}
                  className={`side-item project-item ${color ? 'tinted' : ''}`}
                  style={color ? { '--pc': color } : undefined}
                  aria-label={unread ? `${p.name}, ${unread} unread notifications` : undefined}
                  {...hoverCard.bind(p)}
                >
                  <ProjectIcon project={p} />
                  <span className="side-label">{p.name}</span>
                  {unread > 0 && (
                    <span className="side-notif" aria-hidden>
                      <Bell size={11} strokeWidth={2.5} />
                      {unread > 9 ? '9+' : unread}
                    </span>
                  )}
                </NavLink>
              </motion.div>
            );
          })}
        </nav>
      </section>

      <section className="side-section side-users">
        <div className="side-heading">
          <span className="side-heading-text">Members</span>
          <span className="side-count">
            <span className="presence-inline on" /> {onlineCount} online
          </span>
        </div>
        <nav className="side-list">
          {users.map((u, i) => (
            <motion.div key={u.id} custom={i} variants={listItem} initial="hidden" animate="show">
              <NavLink to={`/users/${u.id}`} className={`side-item user-item ${u.isOnline ? '' : 'offline'}`} {...tip(`${u.displayName}${u.isOnline ? ' · online' : ''}`)}>
                <Avatar user={u} size={28} status tip={false} />
                <span className="side-label">
                  {u.displayName}
                  {u.id === profile.id && <span className="you"> (you)</span>}
                </span>
                {u.role !== 'contributor' && <RoleBadge role={u.role} compact />}
              </NavLink>
            </motion.div>
          ))}
        </nav>
      </section>

      <div className="side-footer">
        <NavLink to="/settings" className="side-footer-link" {...tip('Settings')}>
          <span className="side-footer-avatar">
            <Avatar user={{ ...profile, isOnline: true }} size={34} status tip={false} />
            {collapsed && isOwner && pendingLeaveRequests.length > 0 && <span className="notify-dot">{pendingLeaveRequests.length}</span>}
          </span>
          <div className="side-me">
            <div className="side-me-name">{profile.displayName}</div>
            <div className="side-me-role">{roleLabel(profile.role)}</div>
          </div>
          <span className="settings-btn" data-tip={collapsed ? undefined : 'Settings'}>
            <Settings size={18} />
            {isOwner && pendingLeaveRequests.length > 0 && <span className="notify-dot">{pendingLeaveRequests.length}</span>}
          </span>
        </NavLink>
        <NotificationsButton />
      </div>

      <CreateProjectModal open={creating} onClose={() => setCreating(false)} />
      {hovered && (
        <ProjectHoverCard
          project={hovered}
          rect={hoverCard.hover.rect}
          counts={hoverCard.countsFor(hovered.id)}
          actions={hoverCard.actions[hovered.id]}
          unread={unreadBy[hovered.id] || 0}
          people={(({ managers, contributors }) => [...managers, ...contributors])(projectPeople(hovered, users))}
        />
      )}
    </aside>
  );
}
