import { Film, Gamepad2, Globe } from 'lucide-react';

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
};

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
