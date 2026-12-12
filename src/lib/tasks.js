import { callables } from '../firebase';
import { toDate } from './time';

/**
 * How a task is written in chats: "#10001" for tasks made in the app, "#12" (the issue number) for
 * tasks from GitHub, or "repo#12" when `withRepo` (outside its project). Null until it has a number.
 */
export function taskTag(task, withRepo = false) {
  if (task?.github) return `${withRepo ? task.github.repo.split('/').pop() : ''}#${task.github.number}`;
  return task?.number ? `#${task.number}` : null;
}

// "#123" or "repo#123" as a word of its own (not the "#" part of a web address).
const TAG_RE = /(^|[^\w/#&@.-])((?:[\w.-]+)?#\d{1,9})(?!\w)/g;

/** Splits text into plain strings and { tag } parts. */
export function splitTaskTags(text) {
  const parts = [];
  let last = 0;
  for (const m of text.matchAll(TAG_RE)) {
    const at = m.index + m[1].length;
    if (at > last) parts.push(text.slice(last, at));
    parts.push({ tag: m[2] });
    last = at + m[2].length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** The tasks tagged in a text: { "#10001": "projectId/taskId" }, or null. `tasks` carry their projectId. */
export function findTaskTags(text, tasks, withRepo) {
  const byTag = new Map();
  // App tasks last, so their number wins should an issue ever have the same one.
  for (const t of [...tasks].sort((a, b) => Number(!!b.github) - Number(!!a.github))) {
    for (const tag of [withRepo ? null : taskTag(t), taskTag(t, true)]) if (tag) byTag.set(tag.toLowerCase(), `${t.projectId}/${t.id}`);
  }
  const found = {};
  for (const p of splitTaskTags(text)) {
    const key = p.tag?.toLowerCase();
    if (key && byTag.has(key) && Object.keys(found).length < 20) found[key] = byTag.get(key);
  }
  return Object.keys(found).length ? found : null;
}

const asked = new Map();
/** Asks the server to number tasks that have none: ones made before tasks had numbers. */
export function ensureTaskNumbers(projectId, tasks) {
  const now = Date.now();
  // New tasks are numbered by the server a moment after they're created.
  const missing = tasks.some((t) => !t.github && !t.number && now - (toDate(t.createdAt)?.getTime() ?? 0) > 20000);
  if (!missing || now - (asked.get(projectId) || 0) < 60000) return;
  asked.set(projectId, now);
  callables.numberTasks({ projectId }).catch(() => {});
}
