export function toDate(value) {
  if (!value) return null;
  if (typeof value.toDate === 'function') return value.toDate();
  if (value instanceof Date) return value;
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();

export function formatRelative(value) {
  const d = toDate(value);
  if (!d) return '';
  const diff = (Date.now() - d.getTime()) / 1000;
  if (diff < 45) return 'just now';
  if (diff < 3600) return `${Math.round(diff / 60)}m ago`;
  if (diff < 86400 && sameDay(d, new Date())) return `${Math.round(diff / 3600)}h ago`;
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (sameDay(d, y)) return 'Yesterday';
  return formatDate(d);
}

export function formatDate(value) {
  const d = toDate(value);
  if (!d) return '';
  const opts = { month: 'short', day: 'numeric' };
  if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
  return d.toLocaleDateString(undefined, opts);
}

export function formatTime(value) {
  const d = toDate(value);
  return d ? d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' }) : '';
}

export function formatDayLabel(value) {
  const d = toDate(value);
  if (!d) return '';
  const now = new Date();
  if (sameDay(d, now)) return 'Today';
  const y = new Date();
  y.setDate(y.getDate() - 1);
  if (sameDay(d, y)) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
}

export const todayISO = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const ONLINE_WINDOW_MS = 150_000;
export function isOnline(user, now = Date.now()) {
  const last = toDate(user?.lastActive);
  return !!user?.online && !!last && now - last.getTime() < ONLINE_WINDOW_MS;
}
