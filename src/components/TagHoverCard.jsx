import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { doc } from 'firebase/firestore';
import { FileX, FolderKanban, Lock, UserX } from 'lucide-react';
import { callables, db } from '../firebase';
import { useData } from '../context/DataContext';
import { useAllTasks } from '../hooks/useAllTasks';
import { useDocSnapshot } from '../hooks/useFirestore';
import { PRIORITIES, PROJECT_TYPES, TASK_STATUSES, projectHas } from '../lib/constants';
import { formatRelative } from '../lib/time';
import { DueChip, GitHubChip, TaskNumber } from '../views/TaskBoard';
import Avatar, { AvatarStack } from './Avatar';
import { Spinner } from './EmptyState';
import { ColorDot } from './Select';
import { ProjectCardBody } from './ProjectHoverCard';
import { projectPeople } from './ProjectMembers';
import ProjectIcon from './ProjectIcon';
import RoleBadge from './RoleBadge';

/*
 * Hovering a tag (an @mention, a #task or a tagged project) for a while shows a card about it.
 * Tags opt in with data-card="user:<uid>", "task:<projectId>/<taskId>" or "project:<projectId>".
 * One layer for the whole app listens on the document, so tags rendered as HTML (notes) work too.
 */
const HOVER_DELAY_MS = 1000;
const WIDTH = 300;
const RUNS_FRESH_MS = 15000;
const runsCache = new Map(); // projectId → { at, runs }

function parseCard(value) {
  const at = String(value || '').indexOf(':');
  if (at < 1) return null;
  const kind = value.slice(0, at);
  const id = value.slice(at + 1);
  if (!id || !['user', 'task', 'project'].includes(kind)) return null;
  if (kind === 'task' && !/^[\w-]+\/[\w-]+$/.test(id)) return null;
  return { kind, id };
}

function CardMessage({ icon, children }) {
  return (
    <div className="tag-card-message">
      {icon}
      <span>{children}</span>
    </div>
  );
}

function UserCard({ id }) {
  const { usersById, projects } = useData();
  const user = usersById[id];
  if (!user) return <CardMessage icon={<UserX size={18} />}>This person isn’t in the organization.</CardMessage>;
  const removed = !!user.removed;
  // Projects you can see that they're in (owners and co-owners are in every project).
  const shared = projects.filter((p) => ['owner', 'coowner'].includes(user.role) || (p.members || []).includes(user.id));
  return (
    <>
      <div className="tag-card-user">
        <Avatar user={user} size={44} status={!removed} tip={false} />
        <span className="min0">
          <strong className="tag-card-name">{user.displayName}</strong>
          {user.githubLogin && <span className="muted small block">@{user.githubLogin}</span>}
        </span>
      </div>
      <div className="tag-card-facts">
        {!removed && <RoleBadge role={user.role} />}
        <span className="small muted">
          {removed ? 'No longer in the organization' : user.isOnline ? <span className="tag-card-online">Online</span> : user.lastActive ? `Last seen ${formatRelative(user.lastActive)}` : 'Offline'}
        </span>
      </div>
      {!removed && shared.length > 0 && (
        <div className="tag-card-projects">
          {shared.slice(0, 4).map((p) => (
            <span key={p.id} className="note-project-tag">
              <ProjectIcon project={p} size={11} className="note-project-icon" />
              {p.name}
            </span>
          ))}
          {shared.length > 4 && <span className="note-project-tag more">+{shared.length - 4}</span>}
        </div>
      )}
    </>
  );
}

function TaskCard({ id }) {
  const [projectId, taskId] = id.split('/');
  const { projectById, canAccessProject, projectsLoading, usersById } = useData();
  const project = projectById[projectId];
  const allowed = canAccessProject(project);
  const { data: task, loading } = useDocSnapshot(() => (allowed ? doc(db, 'projects', projectId, 'tasks', taskId) : null), [projectId, taskId, allowed]);

  if (projectsLoading || (allowed && loading && !task))
    return (
      <div className="tag-card-message">
        <Spinner size={16} />
      </div>
    );
  if (!project || (allowed && !task)) return <CardMessage icon={<FileX size={18} />}>This task no longer exists.</CardMessage>;
  if (!allowed)
    return (
      <CardMessage icon={<Lock size={18} />}>
        A task in <strong>{project.name}</strong>. You’re not in this project.
      </CardMessage>
    );

  const status = TASK_STATUSES[task.status || 'todo'];
  const people = (task.assignees || []).map((uid) => usersById[uid]).filter(Boolean);
  return (
    <>
      <div className="tag-card-task-meta">
        <TaskNumber task={task} />
        <GitHubChip task={task} link={false} />
        <span className="tag-card-project">
          <ProjectIcon project={project} size={11} className="note-project-icon" />
          {project.name}
        </span>
      </div>
      <strong className="tag-card-title">{task.title}</strong>
      {task.description && <p className="tag-card-desc">{task.description}</p>}
      <div className="tag-card-facts">
        <span className="tag-card-status">
          <ColorDot color={status.color} />
          {status.label}
        </span>
        <span className={`priority prio-${task.priority || 'medium'}`}>{PRIORITIES[task.priority || 'medium'].label}</span>
        <DueChip due={task.dueDate} done={task.status === 'done'} />
      </div>
      <div className="project-card-row">
        {people.length ? (
          <>
            <AvatarStack users={people} max={4} size={22} />
            <span className="grow small min0 tag-card-ellipsis">{people.length === 1 ? people[0].displayName : `${people.length} assignees`}</span>
          </>
        ) : (
          <span className="small muted">Unassigned</span>
        )}
      </div>
    </>
  );
}

function ProjectCard({ id }) {
  const { projectById, canAccessProject, users, notifications } = useData();
  const project = projectById[id];
  const allowed = canAccessProject(project);
  const hasTasks = allowed && projectHas(project, 'tasks');
  const { tasks, loading } = useAllTasks(hasTasks ? [id] : []);
  const repo = allowed && (project?.repoFullName || project?.repo);
  const [actions, setActions] = useState(() => runsCache.get(id) || null);

  useEffect(() => {
    if (!repo) return undefined;
    const cached = runsCache.get(id);
    if (cached && Date.now() - cached.at < RUNS_FRESH_MS) return undefined;
    let live = true;
    callables
      .runningActions({ projectId: id })
      .then(({ data }) => ({ at: Date.now(), runs: data.runs || [] }))
      .catch(() => ({ at: Date.now(), runs: [] }))
      .then((value) => {
        runsCache.set(id, value);
        if (live) setActions(value);
      });
    return () => {
      live = false;
    };
  }, [id, repo]);

  const counts = useMemo(() => {
    if (loading) return null;
    const out = { todo: 0, inprogress: 0, done: 0 };
    for (const t of tasks) out[t.status || 'todo'] = (out[t.status || 'todo'] || 0) + 1;
    return out;
  }, [tasks, loading]);
  const unread = notifications.filter((n) => !n.read && n.link?.match(/^\/projects\/([^/?#]+)/)?.[1] === id).length;
  const people = useMemo(() => {
    const { managers, contributors } = projectPeople(project, users);
    return [...managers, ...contributors];
  }, [project, users]);

  if (!project) return <CardMessage icon={<FolderKanban size={18} />}>This project no longer exists.</CardMessage>;
  if (!allowed)
    return (
      <>
        <div className="project-card-head">
          <ProjectIcon project={project} size={16} />
          <span className="min0">
            <strong>{project.name}</strong>
            <span className="muted small block">{PROJECT_TYPES[project.type]?.label}</span>
          </span>
        </div>
        {project.description && <p className="tag-card-desc">{project.description}</p>}
        <div className="project-card-row">
          <Lock size={14} />
          <span className="grow">You’re not in this project.</span>
        </div>
      </>
    );
  return (
    <>
      <ProjectCardBody project={project} counts={counts} actions={actions} unread={unread} people={people} />
      {project.description && <p className="tag-card-desc">{project.description}</p>}
    </>
  );
}

function CardPopup({ card, rect }) {
  const ref = useRef(null);
  const [pos, setPos] = useState(null);

  useLayoutEffect(() => {
    const place = () => {
      const h = ref.current?.offsetHeight || 120;
      const below = window.innerHeight - rect.bottom - 12;
      const top = below >= h || below >= rect.top ? rect.bottom + 8 : rect.top - 8 - h;
      setPos({ left: Math.max(8, Math.min(rect.left, window.innerWidth - WIDTH - 8)), top: Math.max(8, Math.min(top, window.innerHeight - h - 8)) });
    };
    place();
    // The card grows as what it shows loads.
    const watch = new ResizeObserver(place);
    if (ref.current) watch.observe(ref.current);
    return () => watch.disconnect();
  }, [rect]);

  return createPortal(
    <div ref={ref} className="project-card tag-card" role="tooltip" style={{ width: WIDTH, left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}>
      {card.kind === 'user' ? <UserCard id={card.id} /> : card.kind === 'task' ? <TaskCard id={card.id} /> : <ProjectCard id={card.id} />}
    </div>,
    document.body,
  );
}

/** Mounted once, inside the data provider. */
export default function TagHoverCards() {
  const [shown, setShown] = useState(null); // { card, rect, key }
  const target = useRef(null);
  const timer = useRef(null);

  useEffect(() => {
    const hide = () => {
      clearTimeout(timer.current);
      target.current = null;
      setShown(null);
    };
    const onOver = (e) => {
      if (e.pointerType === 'touch') return;
      const el = e.target instanceof Element ? e.target.closest('[data-card]') : null;
      if (el === target.current) return;
      hide();
      const card = el && parseCard(el.getAttribute('data-card'));
      if (!card) return;
      target.current = el;
      timer.current = setTimeout(() => {
        if (target.current !== el || !el.isConnected) return;
        setShown({ card, rect: el.getBoundingClientRect(), key: `${card.kind}:${card.id}` });
      }, HOVER_DELAY_MS);
    };
    const onOut = (e) => {
      if (target.current && !target.current.contains(e.relatedTarget)) hide();
    };
    const onScroll = () => target.current && hide();
    document.addEventListener('pointerover', onOver);
    document.addEventListener('pointerout', onOut);
    document.addEventListener('pointerdown', hide, true);
    document.addEventListener('scroll', onScroll, true);
    window.addEventListener('keydown', hide);
    window.addEventListener('blur', hide);
    return () => {
      clearTimeout(timer.current);
      document.removeEventListener('pointerover', onOver);
      document.removeEventListener('pointerout', onOut);
      document.removeEventListener('pointerdown', hide, true);
      document.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('keydown', hide);
      window.removeEventListener('blur', hide);
    };
  }, []);

  return shown ? <CardPopup key={shown.key} card={shown.card} rect={shown.rect} /> : null;
}
