import { useEffect, useMemo, useState } from 'react';
import { Check, TriangleAlert } from 'lucide-react';
import { callables } from '../firebase';
import { useToast } from '../context/ToastContext';
import { TASK_STATUSES } from '../lib/constants';
import { formatRelative, toDate } from '../lib/time';
import Modal, { ConfirmModal } from '../components/Modal';
import SearchInput from '../components/SearchInput';
import { ColorDot } from '../components/Select';

const DAY = 24 * 60 * 60 * 1000;
const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d.getTime();
};

// Quick selections. Each one replaces the current selection with the matching tasks.
const PRESETS = [
  { key: 'todo', label: 'To do', test: (t) => (t.status || 'todo') === 'todo' },
  { key: 'inprogress', label: 'In progress', test: (t) => t.status === 'inprogress' },
  { key: 'done', label: 'Completed', test: (t) => t.status === 'done' },
  { key: 'today', label: 'Created today', test: (t) => (toDate(t.createdAt)?.getTime() ?? 0) >= startOfToday() },
  { key: '7d', label: 'Last 7 days', test: (t) => (toDate(t.createdAt)?.getTime() ?? 0) >= startOfToday() - 6 * DAY },
  { key: '30d', label: 'Last 30 days', test: (t) => (toDate(t.createdAt)?.getTime() ?? 0) >= startOfToday() - 29 * DAY },
  { key: 'older', label: 'Older than 30 days', test: (t) => (toDate(t.createdAt)?.getTime() ?? 0) < startOfToday() - 29 * DAY },
  { key: 'all', label: 'All', test: () => true },
];

/** Owners and co-owners pick tasks to delete in bulk, then confirm. */
export default function ClearTasksModal({ open, onClose, project, tasks }) {
  const toast = useToast();
  const [selected, setSelected] = useState(() => new Set());
  const [preset, setPreset] = useState(null);
  const [search, setSearch] = useState('');
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (open) {
      setSelected(new Set());
      setPreset(null);
      setSearch('');
    }
  }, [open]);

  const sorted = useMemo(() => [...tasks].sort((a, b) => (toDate(b.createdAt)?.getTime() ?? 0) - (toDate(a.createdAt)?.getTime() ?? 0)), [tasks]);
  const q = search.trim().toLowerCase();
  const shown = q ? sorted.filter((t) => t.title?.toLowerCase().includes(q)) : sorted;
  const count = (p) => tasks.filter(p.test).length;

  const applyPreset = (p) => {
    setPreset(p.key);
    setSelected(new Set(tasks.filter(p.test).map((t) => t.id)));
  };
  const toggle = (id) => {
    setPreset(null);
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const remove = async () => {
    setBusy(true);
    try {
      const ids = [...selected].filter((id) => tasks.some((t) => t.id === id));
      const { data } = await callables.clearTasks({ projectId: project.id, taskIds: ids });
      toast.success(`Deleted ${data.deleted} ${data.deleted === 1 ? 'task' : 'tasks'}`);
      setConfirming(false);
      onClose();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const n = selected.size;
  const githubCount = tasks.filter((t) => selected.has(t.id) && t.github).length;

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="Clear tasks"
        size="lg"
        footer={
          <>
            <span className="muted small mr-auto">
              {n} of {tasks.length} selected
            </span>
            <button className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-danger" onClick={() => setConfirming(true)} disabled={!n}>
              Delete {n || ''} {n === 1 ? 'task' : 'tasks'}
            </button>
          </>
        }
      >
        <div className="clear-tasks">
          <div className="field">
            <span className="label">Quick select</span>
            <div className="preset-chips">
              {PRESETS.map((p) => (
                <button key={p.key} type="button" className={`preset-chip ${preset === p.key ? 'on' : ''}`} onClick={() => applyPreset(p)}>
                  {p.label} <span className="preset-count">{count(p)}</span>
                </button>
              ))}
              {n > 0 && (
                <button type="button" className="preset-chip ghost" onClick={() => (setSelected(new Set()), setPreset(null))}>
                  Select none
                </button>
              )}
            </div>
          </div>
          <SearchInput value={search} onChange={setSearch} placeholder="Find a task…" />
          <div className="clear-list" role="listbox" aria-multiselectable="true" aria-label="Tasks">
            {shown.length === 0 && <p className="muted small">{tasks.length ? 'No tasks match.' : 'This project has no tasks.'}</p>}
            {shown.map((t) => {
              const on = selected.has(t.id);
              const s = TASK_STATUSES[t.status || 'todo'];
              return (
                <button key={t.id} type="button" role="option" aria-selected={on} className={`clear-row ${on ? 'selected' : ''}`} onClick={() => toggle(t.id)}>
                  <span className={`pick-check ${on ? 'on' : ''}`}>{on && <Check size={13} strokeWidth={3} />}</span>
                  <span className="grow clear-title">{t.title}</span>
                  <span className="clear-meta">
                    <ColorDot color={s.color} /> {s.label}
                  </span>
                  <span className="clear-meta hide-sm">{formatRelative(t.createdAt)}</span>
                </button>
              );
            })}
          </div>
        </div>
      </Modal>
      <ConfirmModal
        open={confirming}
        onClose={() => setConfirming(false)}
        onConfirm={remove}
        busy={busy}
        danger
        title={`Delete ${n} ${n === 1 ? 'task' : 'tasks'}?`}
        confirmLabel="Delete permanently"
      >
        <p className="warn-line">
          <TriangleAlert size={16} /> This permanently deletes the selected tasks and their discussions. It cannot be undone.
        </p>
        {githubCount > 0 && <p className="muted small">{githubCount} of them came from GitHub issues. The issues stay on GitHub.</p>}
      </ConfirmModal>
    </>
  );
}
