import { useState } from 'react';
import { NavLink, useLocation } from 'react-router';
import { motion } from 'motion/react';
import { FolderPlus, LayoutDashboard, NotebookPen, PanelLeftClose, PanelLeftOpen, Plus, Settings } from 'lucide-react';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { PROJECT_TYPES } from '../lib/constants';
import { roleLabel } from '../lib/roles';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useStoredToggle } from '../hooks/useStoredToggle';
import Avatar from './Avatar';
import RoleBadge from './RoleBadge';
import { AnvilMark } from './Icons';
import CreateProjectModal from './CreateProjectModal';
import { NotificationsButton } from './Notifications';

const listItem = {
  hidden: { opacity: 0, x: -8 },
  show: (i) => ({ opacity: 1, x: 0, transition: { delay: Math.min(i, 12) * 0.025, duration: 0.2 } }),
};

export default function Sidebar() {
  const { profile } = useAuth();
  const { myProjects, users, isManager, isOwner, pendingLeaveRequests, loading } = useData();
  const [creating, setCreating] = useState(false);
  const onlineCount = users.filter((u) => u.isOnline).length;
  // Collapsing only applies on wider screens; on phones the sidebar is its own screen.
  const [collapsedPref, setCollapsed] = useStoredToggle('apf-sidebar-collapsed', false);
  const wide = useMediaQuery('(min-width: 769px)');
  const collapsed = wide && collapsedPref;
  // Collapsed, only icons show: their names appear as tooltips to the right.
  const tip = (text) => (collapsed ? { 'data-tip': text, 'data-tip-pos': 'right' } : {});
  const onOverview = useLocation().pathname === '/overview';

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
        {!onOverview && <NotificationsButton collapsed={collapsed} />}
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
            const Icon = PROJECT_TYPES[p.type]?.icon;
            return (
              <motion.div key={p.id} custom={i} variants={listItem} initial="hidden" animate="show">
                <NavLink to={`/projects/${p.id}`} className="side-item" {...tip(p.name)}>
                  <span className={`side-icon type-${p.type}`}>{Icon && <Icon size={16} />}</span>
                  <span className="side-label">{p.name}</span>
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

      <NavLink to="/settings" className="side-footer" {...tip('Settings')}>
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

      <CreateProjectModal open={creating} onClose={() => setCreating(false)} />
    </aside>
  );
}
