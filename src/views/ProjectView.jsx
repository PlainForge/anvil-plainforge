import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { ExternalLink, FolderX, LayoutGrid, ListTodo, Lock, MessagesSquare, Settings, Users } from 'lucide-react';
import { useData } from '../context/DataContext';
import { PROJECT_TYPES } from '../lib/constants';
import ViewHeader from '../components/ViewHeader';
import EmptyState, { CenterSpinner } from '../components/EmptyState';
import { AvatarStack } from '../components/Avatar';
import Chat from '../components/Chat';
import SidePanel from '../components/SidePanel';
import { GitHubIcon } from '../components/Icons';
import ProjectSettingsModal from '../components/ProjectSettingsModal';
import ContentLibrary from './ContentLibrary';
import TaskBoard from './TaskBoard';

// Content projects have two sections; Tasks comes first and is the default.
const CONTENT_TABS = [
  { value: 'tasks', label: 'Tasks', icon: ListTodo },
  { value: 'library', label: 'Library', icon: LayoutGrid },
];

function ProjectTabs({ value, onChange }) {
  return (
    <nav className="project-tabs" role="tablist" aria-label="Project sections">
      {CONTENT_TABS.map(({ value: v, label, icon: Icon }) => (
        <button key={v} type="button" role="tab" aria-selected={value === v} className={`project-tab ${value === v ? 'active' : ''}`} onClick={() => onChange(v)}>
          <Icon size={15} />
          {label}
        </button>
      ))}
    </nav>
  );
}

export default function ProjectView({ tab = 'main' }) {
  const { projectId } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const section = searchParams.get('tab') === 'library' ? 'library' : 'tasks';
  const { projectById, projectsLoading, canAccessProject, isManager, usersById } = useData();
  const [settings, setSettings] = useState(null);
  const project = projectById[projectId];

  if (projectsLoading) return <CenterSpinner />;
  if (!project)
    return (
      <div className="view">
        <ViewHeader title="Project not found" />
        <EmptyState icon={<FolderX size={30} />} title="This project doesn't exist">
          It may have been deleted.
        </EmptyState>
      </div>
    );
  if (!canAccessProject(project))
    return (
      <div className="view">
        <ViewHeader title={project.name} />
        <EmptyState icon={<Lock size={30} />} title="No access">
          Ask an owner or co-owner to add you to this project.
        </EmptyState>
      </div>
    );

  const meta = PROJECT_TYPES[project.type] || PROJECT_TYPES.content;
  const Icon = meta.icon;
  const members = (project.members || []).map((id) => usersById[id]).filter((u) => u && !u.removed);

  return (
    <div className="view">
      <ViewHeader
        icon={<span className={`side-icon lg type-${project.type}`}><Icon size={20} /></span>}
        title={project.name}
        subtitle={meta.label}
        actions={
          <>
            <button className="members-btn" onClick={() => isManager && setSettings('members')} disabled={!isManager} title="Members">
              {members.length ? <AvatarStack users={members} max={4} size={26} /> : <Users size={16} />}
              <span className="hide-sm">{members.length} {members.length === 1 ? 'member' : 'members'}</span>
            </button>
            {isManager && (
              <button className="btn-icon" onClick={() => setSettings('details')} title="Project settings" aria-label="Project settings">
                <Settings size={18} />
              </button>
            )}
          </>
        }
      >
        {(project.description || project.link || project.repo) && (
          <div className="project-info">
            {project.description && <p className="project-desc">{project.description}</p>}
            <div className="project-links">
              {project.link && (
                <a className="btn btn-soft sm" href={project.link} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} /> {meta.openLabel || 'Open link'}
                </a>
              )}
              {project.repo && (
                <a className="btn btn-soft sm" href={project.repo} target="_blank" rel="noreferrer">
                  <GitHubIcon size={14} /> {project.repoFullName || 'Repository'}
                </a>
              )}
            </div>
          </div>
        )}
      </ViewHeader>

      <div className="split">
        <div className="view-body">
          {project.type === 'content' ? (
            <>
              <ProjectTabs value={section} onChange={(v) => setSearchParams(v === 'tasks' ? {} : { tab: v }, { replace: true })} />
              {section === 'library' ? <ContentLibrary key="library" project={project} /> : <TaskBoard key="tasks" project={project} />}
            </>
          ) : (
            <TaskBoard project={project} />
          )}
        </div>
        <SidePanel title="Group chat" icon={MessagesSquare} storageKey="group-chat" openInitially={tab === 'chat'}>
          <Chat path={['projects', project.id, 'messages']} placeholder={`Message ${project.name}`} emptyTitle="Group chat" emptyText="Messages here are visible to everyone in this project." />
        </SidePanel>
      </div>

      {isManager && <ProjectSettingsModal open={!!settings} initialTab={settings || 'details'} onClose={() => setSettings(null)} project={project} />}
    </div>
  );
}
