import { useEffect, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { doc, updateDoc } from 'firebase/firestore';
import { Bookmark, BookmarkCheck, ExternalLink, FileX, Lock, Pencil, MessageSquareText } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useDocSnapshot } from '../hooks/useFirestore';
import { PRIORITIES, TASK_STATUSES, projectHas } from '../lib/constants';
import { GitHubIcon } from '../components/Icons';
import { ensureTaskNumbers, taskTag } from '../lib/tasks';
import { formatRelative } from '../lib/time';
import ViewHeader from '../components/ViewHeader';
import EmptyState, { CenterSpinner } from '../components/EmptyState';
import Avatar from '../components/Avatar';
import Segmented from '../components/Segmented';
import Chat from '../components/Chat';
import SidePanel from '../components/SidePanel';
import TaskFormModal from './TaskFormModal';
import TaskVideos from './TaskVideos';
import { DueChip, statusUpdate } from './TaskBoard';

export default function TaskDetail() {
  const { projectId, taskId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const { projectById, canAccessProject, isManager, projectsLoading, tracked, setTracked } = useData();
  const lookup = useUserLookup();
  const toast = useToast();
  const project = projectById[projectId];
  const allowed = canAccessProject(project);
  const { data: task, loading } = useDocSnapshot(() => (allowed ? doc(db, 'projects', projectId, 'tasks', taskId) : null), [projectId, taskId, allowed]);
  const [editing, setEditing] = useState(false);
  const back = `/projects/${projectId}`;
  useEffect(() => {
    if (task) ensureTaskNumbers(projectId, [task]);
  }, [projectId, task]);

  if (projectsLoading || (allowed && loading)) return <CenterSpinner />;
  if (!allowed)
    return (
      <div className="view">
        <ViewHeader back="/" title="No access" />
        <EmptyState icon={<Lock size={30} />} title="You can't open this task" />
      </div>
    );
  if (!task)
    return (
      <div className="view">
        <ViewHeader back={back} backLabel={`Back to ${project.name}`} title="Task not found" />
        <EmptyState icon={<FileX size={30} />} title="This task no longer exists" />
      </div>
    );

  const canMove = isManager || task.assignees?.includes(user.uid);
  const creator = task.createdBy === 'github' ? { id: 'github', displayName: task.github?.author ? `@${task.github.author} on GitHub` : 'GitHub' } : lookup(task.createdBy);
  const isTracked = tracked.includes(`${projectId}/${taskId}`);

  const toggleTrack = async () => {
    try {
      await setTracked(projectId, taskId, !isTracked);
      toast.success(isTracked ? 'No longer tracked' : 'Tracked on your overview');
    } catch (err) {
      toast.error(err);
    }
  };

  const setStatus = async (status) => {
    try {
      await updateDoc(doc(db, 'projects', projectId, 'tasks', taskId), statusUpdate(status));
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <div className="view">
      <ViewHeader
        back={back}
        backLabel={`Back to ${project.name}`}
        title={task.title}
        subtitle={[taskTag(task), project.name].filter(Boolean).join(' · ')}
        actions={
          <>
            <button
              className={`btn ${isTracked ? 'btn-primary-soft' : 'btn-soft'}`}
              onClick={toggleTrack}
              aria-pressed={isTracked}
              data-tip={isTracked ? 'Stop tracking this task' : 'Track this task on your overview'}
            >
              {isTracked ? <BookmarkCheck size={15} /> : <Bookmark size={15} />} <span className="hide-sm">{isTracked ? 'Tracked' : 'Track'}</span>
            </button>
            {isManager && (
              <button className="btn btn-soft" onClick={() => setEditing(true)}>
                <Pencil size={15} /> <span className="hide-sm">Edit</span>
              </button>
            )}
          </>
        }
      />
      <div className="detail-layout">
        <div className="detail-main scroll-area">
          <div className="detail-card">
            {task.github && (
              <a className="gh-banner" href={task.github.url} target="_blank" rel="noreferrer">
                <GitHubIcon size={16} />
                <span className="grow">
                  From GitHub issue <strong>#{task.github.number}</strong> in {task.github.repo}
                  <span className="muted small block">Completing this task closes the issue; closing the issue completes the task.</span>
                </span>
                <span className={`gh-state ${task.github.state}`}>{task.github.state === 'closed' ? 'Closed' : 'Open'}</span>
                <ExternalLink size={14} className="muted" />
              </a>
            )}
            {task.autoDone && task.status === 'done' && <p className="muted small">Completed automatically when a linked video was posted.</p>}
            <div className="field">
              <span className="label">Status</span>
              <Segmented value={task.status || 'todo'} onChange={setStatus} disabled={!canMove} options={Object.entries(TASK_STATUSES).map(([value, s]) => ({ value, label: s.label }))} />
              {!canMove && <span className="muted small">Only assignees and managers can change the status.</span>}
            </div>

            <dl className="facts">
              <div>
                <dt>Assignees</dt>
                <dd className="wrap">
                  {task.assignees?.length ? (
                    task.assignees.map((id) => {
                      const u = lookup(id);
                      return (
                        <button key={id} className="inline-user link" onClick={() => navigate(`/users/${id}`)}>
                          <Avatar user={u} size={20} /> {u.displayName}
                        </button>
                      );
                    })
                  ) : (
                    <span className="muted">Unassigned</span>
                  )}
                </dd>
              </div>
              <div>
                <dt>Priority</dt>
                <dd>
                  <span className={`priority prio-${task.priority || 'medium'}`}>{PRIORITIES[task.priority || 'medium'].label}</span>
                </dd>
              </div>
              {task.dueDate && (
                <div>
                  <dt>Due</dt>
                  <dd>
                    <DueChip due={task.dueDate} done={task.status === 'done'} />
                  </dd>
                </div>
              )}
              <div>
                <dt>Created</dt>
                <dd>
                  {formatRelative(task.createdAt)}
                  <span className="inline-user">
                    {creator.id === 'github' ? <GitHubIcon size={16} /> : <Avatar user={creator} size={18} />} {creator.displayName}
                  </span>
                </dd>
              </div>
            </dl>

            <div className="field">
              <span className="label">Description</span>
              {task.description ? <p className="prewrap">{task.description}</p> : <p className="muted">No description.</p>}
            </div>
          </div>
          {projectHas(project, 'library') && <TaskVideos projectId={projectId} task={task} />}
        </div>
        <SidePanel title="Discussion" icon={MessageSquareText} storageKey="discussion">
          <Chat path={['projects', projectId, 'tasks', taskId, 'comments']} placeholder="Add to the discussion…" emptyTitle="No comments yet" emptyText="Discuss this task with the team." />
        </SidePanel>
      </div>
      {isManager && <TaskFormModal open={editing} onClose={() => setEditing(false)} project={project} task={task} onDeleted={() => navigate(back)} />}
    </div>
  );
}
