import { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, deleteDoc, deleteField, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Trash2 } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { TASK_STATUSES } from '../lib/constants';
import { isManagerRole } from '../lib/roles';
import Modal, { ConfirmModal } from '../components/Modal';
import Segmented from '../components/Segmented';
import Select from '../components/Select';
import DatePicker from '../components/DatePicker';
import { priorityOptions } from './TaskBoard';
import UserPicker from '../components/UserPicker';

const empty = { title: '', description: '', status: 'todo', priority: 'medium', assignees: [], dueDate: '' };

export default function TaskFormModal({ open, onClose, project, task, onDeleted }) {
  const { user } = useAuth();
  const { users } = useData();
  const toast = useToast();
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (open) setForm(task ? { ...empty, title: task.title, description: task.description || '', status: task.status || 'todo', priority: task.priority || 'medium', assignees: task.assignees || [], dueDate: task.dueDate || '' } : empty);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Anyone in the project can be assigned: its contributors plus owners/co-owners.
  const assignable = useMemo(
    () => users.filter((u) => (project.members || []).includes(u.id) || isManagerRole(u.role) || form.assignees.includes(u.id)),
    [users, project.members, form.assignees],
  );

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const save = async (e) => {
    e?.preventDefault();
    if (!form.title.trim()) return;
    setSaving(true);
    try {
      const data = {
        title: form.title.trim().slice(0, 200),
        description: form.description.trim().slice(0, 8000),
        status: form.status,
        priority: form.priority,
        assignees: form.assignees,
        dueDate: form.dueDate || null,
        updatedAt: serverTimestamp(),
      };
      if (task) {
        if (task.status !== form.status) {
          data.completedAt = form.status === 'done' ? serverTimestamp() : null;
          data.autoDone = deleteField();
        }
        await updateDoc(doc(db, 'projects', project.id, 'tasks', task.id), data);
        toast.success('Task updated');
      } else {
        await addDoc(collection(db, 'projects', project.id, 'tasks'), {
          ...data,
          createdBy: user.uid,
          createdAt: serverTimestamp(),
          completedAt: form.status === 'done' ? serverTimestamp() : null,
        });
        toast.success('Task created');
      }
      onClose();
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await deleteDoc(doc(db, 'projects', project.id, 'tasks', task.id));
      toast.success('Task deleted');
      setConfirmDelete(false);
      onClose();
      onDeleted?.();
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title={task ? 'Edit task' : 'New task'}
        size="lg"
        footer={
          <>
            {task && (
              <button className="btn btn-danger-ghost mr-auto" onClick={() => setConfirmDelete(true)} disabled={saving}>
                <Trash2 size={16} /> Delete
              </button>
            )}
            <button className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={save} disabled={saving || !form.title.trim()}>
              {saving ? 'Saving…' : task ? 'Save changes' : 'Create task'}
            </button>
          </>
        }
      >
        <form className="task-form" onSubmit={save}>
          <div className="form">
            <label className="field">
              <span className="label">Title</span>
              <input className="input" value={form.title} onChange={set('title')} maxLength={200} required autoFocus />
            </label>
            <label className="field">
              <span className="label">
                Description <span className="optional">optional</span>
              </span>
              <textarea className="input" rows={6} value={form.description} onChange={set('description')} />
            </label>
            <div className="field">
              <span className="label">Status</span>
              <Segmented value={form.status} onChange={(status) => setForm((f) => ({ ...f, status }))} options={Object.entries(TASK_STATUSES).map(([value, s]) => ({ value, label: s.label }))} />
            </div>
            <div className="field-row">
              <div className="field grow">
                <span className="label">Priority</span>
                <Select value={form.priority} onChange={(priority) => setForm((f) => ({ ...f, priority }))} ariaLabel="Priority" options={priorityOptions} />
              </div>
              <div className="field grow">
                <span className="label">
                  Due date <span className="optional">optional</span>
                </span>
                <DatePicker value={form.dueDate} onChange={(dueDate) => setForm((f) => ({ ...f, dueDate }))} ariaLabel="Due date" />
              </div>
            </div>
          </div>
          <div className="field">
            <span className="label">Assignees</span>
            <UserPicker users={assignable} selected={form.assignees} onChange={(assignees) => setForm((f) => ({ ...f, assignees }))} emptyText="Add members to this project first." />
          </div>
        </form>
      </Modal>
      {task && (
        <ConfirmModal open={confirmDelete} onClose={() => setConfirmDelete(false)} onConfirm={remove} busy={saving} danger title="Delete this task?" confirmLabel="Delete">
          “{task.title}” and its discussion will be removed.
        </ConfirmModal>
      )}
    </>
  );
}
