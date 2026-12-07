import { Film, Gamepad2, Globe, Shapes } from 'lucide-react';

export const PROJECT_TYPES = {
  content: {
    label: 'Content',
    icon: Film,
    blurb: 'A library of AI videos and images for YouTube, TikTok and other platforms.',
  },
  roblox: {
    label: 'Roblox game',
    icon: Gamepad2,
    blurb: 'A Roblox experience with a task board for the team.',
    linkLabel: 'Roblox place link',
    linkPlaceholder: 'https://www.roblox.com/games/…',
    openLabel: 'Open place',
  },
  webapp: {
    label: 'Web application',
    icon: Globe,
    blurb: 'A website or web app with a task board for the team.',
    linkLabel: 'Website URL',
    linkPlaceholder: 'https://…',
    openLabel: 'Open site',
  },
  custom: {
    label: 'Custom',
    icon: Shapes,
    blurb: 'Anything else. Choose its sections: library, task board and group chat.',
    linkLabel: 'Site link',
    linkPlaceholder: 'https://…',
    openLabel: 'Open site',
  },
};

/** Sections a custom project can switch on or off. */
export const PROJECT_FEATURES = {
  tasks: { label: 'Task board', blurb: 'To do, In progress and Completed columns.' },
  library: { label: 'Library', blurb: 'Videos and images from Google Drive.' },
  chat: { label: 'Group chat', blurb: 'A chat for everyone in the project.' },
};

/** Whether a project has a section. Custom projects choose theirs; the other types always have their own. */
export function projectHas(project, feature) {
  if (!project) return false;
  if (project.type === 'custom') return project.features?.[feature] === true;
  if (feature === 'library') return project.type === 'content';
  return feature === 'tasks' || feature === 'chat';
}

/** Projects that can link a repository and a site link. */
export const hasRepo = (type) => type !== 'content';
/** Projects that can link a Google Drive folder for their library. */
export const canLinkDrive = (type, features) => type === 'content' || (type === 'custom' && features?.library === true);

export const PLATFORMS = {
  youtube: { label: 'YouTube', color: '#ef4444' },
  tiktok: { label: 'TikTok', color: '#14b8a6' },
  instagram: { label: 'Instagram', color: '#d946ef' },
  facebook: { label: 'Facebook', color: '#3b82f6' },
  x: { label: 'X', color: '#71717a' },
  other: { label: 'Other', color: '#a16207' },
};

export const TASK_STATUSES = {
  todo: { label: 'To do', color: 'var(--status-todo)' },
  inprogress: { label: 'In progress', color: 'var(--status-progress)' },
  done: { label: 'Completed', color: 'var(--status-done)' },
};

export const PRIORITIES = {
  low: { label: 'Low', weight: 0, color: '#94a3b8' },
  medium: { label: 'Medium', weight: 1, color: '#60a5fa' },
  high: { label: 'High', weight: 2, color: '#f59e0b' },
  urgent: { label: 'Urgent', weight: 3, color: '#ef4444' },
};
