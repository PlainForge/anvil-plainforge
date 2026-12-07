import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { arrayRemove, arrayUnion, doc, updateDoc } from 'firebase/firestore';
import { MessageCircle, Settings, UserMinus, UserX } from 'lucide-react';
import { callables, db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { PROJECT_TYPES } from '../lib/constants';
import { canManageUser, isManagerRole } from '../lib/roles';
import { formatRelative } from '../lib/time';
import ViewHeader from '../components/ViewHeader';
import EmptyState, { CenterSpinner } from '../components/EmptyState';
import Avatar from '../components/Avatar';
import RoleBadge from '../components/RoleBadge';
import Segmented from '../components/Segmented';
import { ConfirmModal } from '../components/Modal';
import { GitHubIcon } from '../components/Icons';
import Chat from '../components/Chat';
import SidePanel from '../components/SidePanel';

export function ProjectList({ projects, emptyText, canOpen }) {
  if (!projects.length) return <p className="muted">{emptyText}</p>;
  return (
    <div className="project-list">
      {projects.map((p) => {
        const Icon = PROJECT_TYPES[p.type]?.icon;
        const content = (
          <>
            <span className={`side-icon type-${p.type}`}>{Icon && <Icon size={16} />}</span>
            <span className="grow">
              <strong>{p.name}</strong>
              <span className="muted small block">{PROJECT_TYPES[p.type]?.label}</span>
            </span>
          </>
        );
        return canOpen(p) ? (
          <Link key={p.id} to={`/projects/${p.id}`} className="project-row">
            {content}
          </Link>
        ) : (
          <div key={p.id} className="project-row disabled">
            {content}
          </div>
        );
      })}
    </div>
  );
}

export default function UserView() {
  const { userId } = useParams();
  const navigate = useNavigate();
  const { profile } = useAuth();
  const { usersById, projects, canAccessProject, loading, notifications, markRead } = useData();
  const toast = useToast();
  const [params] = useSearchParams();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [busy, setBusy] = useState(false);
  const target = usersById[userId];
  // Direct messages: one conversation per pair of users, id = both uids sorted and joined by "_".
  const dmId = [profile.id, userId].sort().join('_');
  const dmNotice = notifications.find((n) => n.id === `dm_${dmId}`);

  // Opening the conversation counts as reading its "new message" notification.
  useEffect(() => {
    if (dmNotice && !dmNotice.read) markRead(dmNotice);
  }, [dmNotice, markRead]);

  if (loading) return <CenterSpinner />;
  if (!target || target.removed)
    return (
      <div className="view">
        <ViewHeader title="User not found" />
        <EmptyState icon={<UserX size={30} />} title="This user isn't in the organization" />
      </div>
    );

  const isSelf = target.id === profile.id;
  const canManage = canManageUser(profile, target);
  const targetIsManager = isManagerRole(target.role);
  const theirProjects = targetIsManager ? projects : projects.filter((p) => (p.members || []).includes(target.id));

  const toggleProject = async (p, on) => {
    try {
      await updateDoc(doc(db, 'projects', p.id), { members: on ? arrayUnion(target.id) : arrayRemove(target.id) });
    } catch (err) {
      toast.error(err);
    }
  };

  const setRole = async (role) => {
    try {
      await updateDoc(doc(db, 'users', target.id), { role });
      toast.success(`${target.displayName} is now ${role === 'coowner' ? 'a co-owner' : 'a contributor'}`);
    } catch (err) {
      toast.error(err);
    }
  };

  const remove = async () => {
    setBusy(true);
    try {
      await callables.removeUser({ uid: target.id });
      toast.success(`${target.displayName} was removed`);
      setConfirmRemove(false);
      navigate('/');
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="view">
      <ViewHeader
        title={target.displayName}
        subtitle={target.githubLogin ? `@${target.githubLogin}` : undefined}
        actions={
          isSelf && (
            <Link to="/settings" className="btn btn-soft">
              <Settings size={15} /> <span className="hide-sm">Settings</span>
            </Link>
          )
        }
      />
      <div className="split">
        {!isSelf && (
          <SidePanel title={`Message ${target.displayName.split(' ')[0]}`} icon={MessageCircle} storageKey="direct-messages" side="left" openInitially={params.get('chat') === '1'}>
            <Chat
              path={['dms', dmId, 'messages']}
              placeholder={`Message ${target.displayName}`}
              emptyTitle="Direct messages"
              emptyText={`Only you and ${target.displayName.split(' ')[0]} can see these messages.`}
              canModerate={false}
            />
          </SidePanel>
        )}
      <div className="scroll-area">
        <div className="page">
          <section className="profile-hero">
            <Avatar user={target} size={88} status />
            <div>
              <h2>{target.displayName}</h2>
              <div className="profile-meta">
                <RoleBadge role={target.role} />
                <span className={`status-text ${target.isOnline ? 'on' : ''}`}>
                  {target.isOnline ? 'Online' : target.lastActive ? `Last seen ${formatRelative(target.lastActive)}` : 'Offline'}
                </span>
              </div>
              {target.githubLogin && (
                <a className="gh-link" href={`https://github.com/${target.githubLogin}`} target="_blank" rel="noreferrer">
                  <GitHubIcon size={14} /> {target.githubLogin}
                </a>
              )}
            </div>
          </section>

          <section className="card-section">
            <h3>Projects</h3>
            {targetIsManager && <p className="muted small mb">{target.role === 'owner' ? 'Owners' : 'Co-owners'} have access to every project.</p>}
            <ProjectList projects={theirProjects} emptyText="Not in any projects yet." canOpen={canAccessProject} />
          </section>

          {canManage && (
            <section className="card-section manage">
              <h3>Manage {target.displayName.split(' ')[0]}</h3>

              {profile.role === 'owner' && (
                <div className="manage-row">
                  <div>
                    <strong>Role</strong>
                    <p className="muted small">Co-owners can manage every project and contributor.</p>
                  </div>
                  <Segmented
                    value={target.role}
                    onChange={setRole}
                    options={[
                      { value: 'contributor', label: 'Contributor' },
                      { value: 'coowner', label: 'Co-Owner' },
                    ]}
                  />
                </div>
              )}

              {!targetIsManager && (
                <div className="manage-block">
                  <strong>Project access</strong>
                  <p className="muted small mb">Choose which projects {target.displayName.split(' ')[0]} works on.</p>
                  {projects.length === 0 ? (
                    <p className="muted">No projects yet.</p>
                  ) : (
                    <div className="toggle-list">
                      {projects.map((p) => {
                        const on = (p.members || []).includes(target.id);
                        const Icon = PROJECT_TYPES[p.type]?.icon;
                        return (
                          <label key={p.id} className="toggle-row">
                            <span className={`side-icon type-${p.type}`}>{Icon && <Icon size={14} />}</span>
                            <span className="grow">{p.name}</span>
                            <input type="checkbox" className="switch" checked={on} onChange={(e) => toggleProject(p, e.target.checked)} />
                          </label>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              <div className="danger-zone">
                <div>
                  <strong>Remove from organization</strong>
                  <p className="muted small">Revokes their access to this app and removes them from all projects.</p>
                </div>
                <button className="btn btn-danger-ghost" onClick={() => setConfirmRemove(true)}>
                  <UserMinus size={16} /> Remove
                </button>
              </div>
            </section>
          )}
        </div>
      </div>
      </div>
      <ConfirmModal open={confirmRemove} onClose={() => setConfirmRemove(false)} onConfirm={remove} busy={busy} danger title={`Remove ${target.displayName}?`} confirmLabel="Remove user">
        They will be signed out and lose access to every project. Their messages and items stay. An owner can restore them later from the Firebase console.
      </ConfirmModal>
    </div>
  );
}
