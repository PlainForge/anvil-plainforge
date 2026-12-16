import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { ExternalLink, FolderOpen, FolderX, GitCommitHorizontal, LayoutGrid, Workflow, ListTodo, Lock, MessagesSquare, Settings, Shapes, Users } from 'lucide-react';
import { useData } from '../context/DataContext';
import { PROJECT_TYPES, projectHas } from '../lib/constants';
import { driveFolderId, driveFolderUrl } from '../lib/drive';
import ViewHeader from '../components/ViewHeader';
import EmptyState, { CenterSpinner } from '../components/EmptyState';
import { AvatarStack } from '../components/Avatar';
import Chat from '../components/Chat';
import SidePanel from '../components/SidePanel';
import { GitHubIcon } from '../components/Icons';
import ProjectSettingsModal from '../components/ProjectSettingsModal';
import ProjectIcon from '../components/ProjectIcon';
import ProjectMembersModal, { projectPeople } from '../components/ProjectMembers';
import ContentLibrary from './ContentLibrary';
import TaskBoard from './TaskBoard';
import RepoCommits from './RepoCommits';
import RepoActions from './RepoActions';

// Projects with both a task board and a library show them as tabs; Tasks comes first and is the default.
const SECTION_TABS = [
  { value: 'tasks', label: 'Tasks', icon: ListTodo },
  { value: 'library', label: 'Library', icon: LayoutGrid },
  // The linked repository's history, read live from GitHub.
  { value: 'commits', label: 'Commits', icon: GitCommitHorizontal },
  // Its GitHub Actions workflows: live runs, jobs and steps, and running them by hand.
  { value: 'actions', label: 'Actions', icon: Workflow },
];
const hasSection = (project, value) => (value === 'commits' || value === 'actions' ? !!(project.repoFullName || project.repo) : projectHas(project, value));

function ProjectTabs({ tabs, value, onChange }) {
  return (
    <nav className="project-tabs" role="tablist" aria-label="Project sections">
      {tabs.map(({ value: v, label, icon: Icon }) => (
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
  const { projectById, projectsLoading, canAccessProject, isManager, users } = useData();
  const [showMembers, setShowMembers] = useState(false);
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
  const people = projectPeople(project, users);
  const members = [...people.managers, ...people.contributors];
  const tabs = SECTION_TABS.filter((t) => hasSection(project, t.value));
  const section = tabs.find((t) => t.value === searchParams.get('tab'))?.value || tabs[0]?.value || null;
  const hasChat = projectHas(project, 'chat');
  const folderId = projectHas(project, 'library') ? driveFolderId(project.driveFolder) : null;
  const chat = (
    <Chat path={['projects', project.id, 'messages']} placeholder={`Message ${project.name}`} emptyTitle="Group chat" emptyText="Messages here are visible to everyone in this project." />
  );

  return (
    <div className="view">
      <ViewHeader
        icon={<ProjectIcon project={project} size={20} className="lg" />}
        title={project.name}
        subtitle={meta.label}
        actions={
          <>
            <button className="members-btn" onClick={() => (isManager ? setSettings('members') : setShowMembers(true))} data-tip={isManager ? 'Manage members' : 'Members'}>
              {members.length ? <AvatarStack users={members} max={4} size={26} /> : <Users size={16} />}
              <span className="hide-sm">{members.length} {members.length === 1 ? 'member' : 'members'}</span>
            </button>
            {isManager && (
              <button className="btn-icon" onClick={() => setSettings('details')} data-tip="Project settings" aria-label="Project settings">
                <Settings size={18} />
              </button>
            )}
          </>
        }
      >
        {(project.description || project.link || project.repo || folderId) && (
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
              {folderId && (
                <a className="btn btn-soft sm" href={driveFolderUrl(folderId)} target="_blank" rel="noreferrer">
                  <FolderOpen size={14} /> Drive folder
                </a>
              )}
            </div>
          </div>
        )}
      </ViewHeader>

      <div className="split">
        <div className="view-body">
          {tabs.length > 1 && <ProjectTabs tabs={tabs} value={section} onChange={(v) => setSearchParams(v === tabs[0].value ? {} : { tab: v }, { replace: true })} />}
          {section === 'library' ? (
            <ContentLibrary key="library" project={project} />
          ) : section === 'tasks' ? (
            <TaskBoard key="tasks" project={project} />
          ) : section === 'commits' ? (
            <RepoCommits key="commits" project={project} />
          ) : section === 'actions' ? (
            <RepoActions key="actions" project={project} />
          ) : hasChat ? (
            // A project with only a group chat shows the chat as its page.
            <div className="chat-page">{chat}</div>
          ) : (
            <EmptyState icon={<Shapes size={30} />} title="No sections yet">
              {isManager ? 'Turn on a library, task board or group chat in project settings.' : 'An owner or co-owner can turn on sections for this project.'}
            </EmptyState>
          )}
        </div>
        {hasChat && section && (
          <SidePanel title="Group chat" icon={MessagesSquare} storageKey="group-chat" openInitially={tab === 'chat'}>
            {chat}
          </SidePanel>
        )}
      </div>

      <ProjectMembersModal open={showMembers} onClose={() => setShowMembers(false)} project={project} users={users} />
      {isManager && <ProjectSettingsModal open={!!settings} initialTab={settings || 'details'} onClose={() => setSettings(null)} project={project} />}
    </div>
  );
}
