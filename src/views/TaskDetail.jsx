import { useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import { doc, updateDoc } from 'firebase/firestore';
import { FileX, Lock, Pencil, MessageSquareText } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useDocSnapshot } from '../hooks/useFirestore';
import { PRIORITIES, TASK_STATUSES } from '../lib/constants';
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
  const { projectById, canAccessProject, isManager, projectsLoading } = useData();
  const lookup = useUserLookup();
  const toast = useToast();
  const project = projectById[projectId];
  const allowed = canAccessProject(project);
  const { data: task, loading } = useDocSnapshot(() => (allowed ? doc(db, 'projects', projectId, 'tasks', taskId) : null), [projectId, taskId, allowed]);
  const [editing, setEditing] = useState(false);
  const back = `/projects/${projectId}`;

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
  const creator = lookup(task.createdBy);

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
        subtitle={project.name}
        actions={
          isManager && (
            <button className="btn btn-soft" onClick={() => setEditing(true)}>
              <Pencil size={15} /> <span className="hide-sm">Edit</span>
            </button>
          )
        }
      />
      <div className="detail-layout">
        <div className="detail-main scroll-area">
          <div className="detail-card">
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
                    <Avatar user={creator} size={18} /> {creator.displayName}
                  </span>
                </dd>
              </div>
            </dl>

            <div className="field">
              <span className="label">Description</span>
              {task.description ? <p className="prewrap">{task.description}</p> : <p className="muted">No description.</p>}
            </div>
          </div>
          {project.type === 'content' && <TaskVideos projectId={projectId} task={task} />}
        </div>
        <SidePanel title="Discussion" icon={MessageSquareText} storageKey="discussion">
          <Chat path={['projects', projectId, 'tasks', taskId, 'comments']} placeholder="Add to the discussion…" emptyTitle="No comments yet" emptyText="Discuss this task with the team." />
        </SidePanel>
      </div>
      {isManager && <TaskFormModal open={editing} onClose={() => setEditing(false)} project={project} task={task} onDeleted={() => navigate(back)} />}
    </div>
  );
}
