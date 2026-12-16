import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Workflow } from 'lucide-react';
import { PROJECT_TYPES, TASK_STATUSES, projectHas } from '../lib/constants';
import ProjectIcon from './ProjectIcon';
import { AvatarStack } from './Avatar';
import { Spinner } from './EmptyState';

/** A project's tasks per column, GitHub Actions running now, unread notifications and who's online. */
export function ProjectCardBody({ project, counts, actions, unread, people }) {
  const online = people.filter((u) => u.isOnline);
  const running = actions?.runs || [];
  return (
    <>
      <div className="project-card-head">
        <ProjectIcon project={project} size={16} />
        <span className="min0">
          <strong>{project.name}</strong>
          <span className="muted small block">{PROJECT_TYPES[project.type]?.label}</span>
        </span>
      </div>

      {projectHas(project, 'tasks') && (
        <div className="project-card-tasks">
          {Object.entries(TASK_STATUSES).map(([key, s]) => (
            <span key={key} className="project-card-stat">
              <strong style={{ color: s.color }}>{counts ? counts[key] : <Spinner size={11} />}</strong>
              <span>{s.label}</span>
            </span>
          ))}
        </div>
      )}

      {running.length > 0 && (
        <div className="project-card-row running">
          <Workflow size={14} />
          <span className="min0">
            {running.length} {running.length === 1 ? 'workflow' : 'workflows'} running
            <span className="muted small block project-card-runs">{[...new Set(running.map((r) => r.name))].join(' · ')}</span>
          </span>
        </div>
      )}

      {unread > 0 && (
        <div className="project-card-row notif">
          <Bell size={14} />
          <span>
            {unread} unread {unread === 1 ? 'notification' : 'notifications'}
          </span>
        </div>
      )}

      <div className="project-card-row">
        <span className={`presence-inline ${online.length ? 'on' : ''}`} />
        <span className="grow">
          {online.length} of {people.length} {people.length === 1 ? 'member' : 'members'} online
        </span>
        {online.length > 0 && <AvatarStack users={online} max={3} size={22} />}
      </div>
    </>
  );
}

/**
 * What's going on in a project, shown next to it in the sidebar while hovered.
 */
export default function ProjectHoverCard({ rect, ...props }) {
  const ref = useRef(null);
  const [top, setTop] = useState(rect.top);
  useLayoutEffect(() => {
    const h = ref.current?.offsetHeight || 0;
    setTop(Math.max(8, Math.min(rect.top + rect.height / 2 - 28, window.innerHeight - h - 8)));
  }, [rect, props.counts, props.actions, props.unread]);

  return createPortal(
    <div ref={ref} className="project-card" role="tooltip" style={{ left: rect.right + 10, top }}>
      <ProjectCardBody {...props} />
    </div>,
    document.body,
  );
}
