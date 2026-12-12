import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import { motion } from 'motion/react';
import { doc, updateDoc } from 'firebase/firestore';
import { ArrowRight, Bookmark, BookmarkCheck, FileX, Lock, X } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useDocSnapshot } from '../hooks/useFirestore';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { PRIORITIES, TASK_STATUSES } from '../lib/constants';
import { DueChip, GitHubChip, TaskNumber, statusUpdate } from '../views/TaskBoard';
import Avatar from './Avatar';
import Modal from './Modal';
import Segmented from './Segmented';
import { Spinner } from './EmptyState';

const WIDTH = 360;

/** A linked task at a glance, with its status, tracking and a way to open it. */
function TaskCard({ projectId, taskId, onClose }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { projectById, canAccessProject, projectsLoading, isManager, tracked, setTracked } = useData();
  const lookup = useUserLookup();
  const toast = useToast();
  const project = projectById[projectId];
  const allowed = canAccessProject(project);
  const { data: task, loading } = useDocSnapshot(() => (allowed ? doc(db, 'projects', projectId, 'tasks', taskId) : null), [projectId, taskId, allowed]);

  if (projectsLoading || (allowed && loading && !task))
    return (
      <div className="task-pop-empty">
        <Spinner size={18} />
      </div>
    );
  if (!allowed || !task)
    return (
      <div className="task-pop-empty">
        {allowed || !project ? <FileX size={22} /> : <Lock size={22} />}
        <span>{allowed || !project ? 'This task no longer exists.' : 'You’re not in this task’s project.'}</span>
      </div>
    );

  const canMove = isManager || task.assignees?.includes(user.uid);
  const isTracked = tracked.includes(`${projectId}/${taskId}`);
  const go = (path) => {
    onClose();
    navigate(path);
  };
  const run = (promise) => promise.catch((err) => toast.error(err));

  return (
    <div className="task-pop-card">
      <div className="task-pop-meta">
        <TaskNumber task={task} />
        <GitHubChip task={task} />
        <span className="muted small">{project.name}</span>
      </div>
      <h3 className="task-pop-title">{task.title}</h3>
      {task.description && <p className="task-pop-desc">{task.description}</p>}
      <Segmented
        value={task.status || 'todo'}
        onChange={(status) => run(updateDoc(doc(db, 'projects', projectId, 'tasks', taskId), statusUpdate(status)))}
        disabled={!canMove}
        options={Object.entries(TASK_STATUSES).map(([value, s]) => ({ value, label: s.label }))}
      />
      <div className="task-pop-facts">
        <span className={`priority prio-${task.priority || 'medium'}`}>{PRIORITIES[task.priority || 'medium'].label}</span>
        <DueChip due={task.dueDate} done={task.status === 'done'} />
        {task.assignees?.length ? (
          task.assignees.map((id) => (
            <button key={id} type="button" className="inline-user link" onClick={() => go(`/users/${id}`)}>
              <Avatar user={lookup(id)} size={18} tip={false} /> {lookup(id).displayName}
            </button>
          ))
        ) : (
          <span className="muted small">Unassigned</span>
        )}
      </div>
      <div className="task-pop-actions">
        <button type="button" className={`btn ${isTracked ? 'btn-primary-soft' : 'btn-soft'}`} aria-pressed={isTracked} onClick={() => run(setTracked(projectId, taskId, !isTracked))}>
          {isTracked ? <BookmarkCheck size={15} /> : <Bookmark size={15} />} {isTracked ? 'Tracked' : 'Track'}
        </button>
        <button type="button" className="btn btn-primary" onClick={() => go(`/projects/${projectId}/tasks/${taskId}`)}>
          Open task <ArrowRight size={15} />
        </button>
      </div>
    </div>
  );
}

/** The task card next to the clicked tag (`anchor`: its element); a sheet on narrow screens. */
export default function TaskPopover({ taskRef, anchor, onClose }) {
  const wide = useMediaQuery('(min-width: 901px)');
  const popRef = useRef(null);
  const [pos, setPos] = useState(null);
  const [projectId, taskId] = taskRef.split('/');
  const closeRef = useRef(onClose);
  closeRef.current = onClose;

  useLayoutEffect(() => {
    if (!wide) return undefined;
    const place = () => {
      const r = anchor.getBoundingClientRect();
      const h = popRef.current?.offsetHeight || 260;
      const below = window.innerHeight - r.bottom - 14;
      const top = below >= h || below >= r.top ? r.bottom + 6 : r.top - 6 - h;
      setPos({ left: Math.max(8, Math.min(r.left, window.innerWidth - WIDTH - 8)), top: Math.max(8, Math.min(top, window.innerHeight - h - 8)) });
    };
    place();
    // The card grows once the task has loaded.
    const watch = new ResizeObserver(place);
    if (popRef.current) watch.observe(popRef.current);
    window.addEventListener('resize', place);
    return () => {
      watch.disconnect();
      window.removeEventListener('resize', place);
    };
  }, [wide, anchor]);

  useEffect(() => {
    if (!wide) return undefined;
    const onDown = (e) => !popRef.current?.contains(e.target) && !anchor.contains(e.target) && closeRef.current();
    const onKey = (e) => e.key === 'Escape' && closeRef.current();
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    popRef.current?.focus();
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [wide, anchor]);

  const card = <TaskCard projectId={projectId} taskId={taskId} onClose={onClose} />;
  if (!wide)
    return (
      <Modal open onClose={onClose} title="Task">
        {card}
      </Modal>
    );
  return createPortal(
    <motion.div
      ref={popRef}
      className="task-pop"
      role="dialog"
      aria-label="Linked task"
      tabIndex={-1}
      style={{ width: WIDTH, left: pos?.left ?? 0, top: pos?.top ?? 0, visibility: pos ? 'visible' : 'hidden' }}
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.12 }}
    >
      <button type="button" className="btn-icon sm task-pop-close" onClick={onClose} aria-label="Close">
        <X size={15} />
      </button>
      {card}
    </motion.div>,
    document.body,
  );
}
