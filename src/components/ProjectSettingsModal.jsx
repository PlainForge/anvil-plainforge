import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Trash2 } from 'lucide-react';
import { callables, db } from '../firebase';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { PROJECT_TYPES } from '../lib/constants';
import Modal, { ConfirmModal } from './Modal';
import Segmented from './Segmented';
import UserPicker from './UserPicker';
import RepoSelect from './RepoSelect';

export default function ProjectSettingsModal({ open, onClose, project, initialTab = 'details' }) {
  const { users } = useData();
  const toast = useToast();
  const navigate = useNavigate();
  const [tab, setTab] = useState(initialTab);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setForm({
        name: project.name || '',
        description: project.description || '',
        link: project.link || '',
        repo: project.repo ? { url: project.repo, fullName: project.repoFullName || '' } : null,
        members: project.members || [],
      });
    }
    // Reset only when the modal opens so live updates don't clobber edits in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  const meta = PROJECT_TYPES[project.type] || {};
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const contributors = users.filter((u) => u.role === 'contributor');

  const save = async (e) => {
    e?.preventDefault();
    if (!form.name?.trim()) return;
    setSaving(true);
    try {
      const data = {
        name: form.name.trim().slice(0, 80),
        description: form.description.trim().slice(0, 1000),
        members: form.members,
        updatedAt: serverTimestamp(),
      };
      if (project.type !== 'content') data.link = form.link.trim();
      if (project.type !== 'content') {
        data.repo = form.repo?.url?.trim() || '';
        data.repoFullName = form.repo?.url ? form.repo.fullName || '' : '';
      }
      await updateDoc(doc(db, 'projects', project.id), data);
      toast.success('Project updated');
      onClose();
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      await callables.deleteProject({ projectId: project.id });
      toast.success(`${project.name} deleted`);
      setConfirmDelete(false);
      onClose();
      navigate('/');
    } catch (err) {
      toast.error(err);
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <Modal
        open={open}
        onClose={onClose}
        title="Project settings"
        footer={
          <>
            <button className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={save} disabled={saving || !form.name?.trim()}>
              {saving ? 'Saving…' : 'Save changes'}
            </button>
          </>
        }
      >
        <Segmented
          value={tab}
          onChange={setTab}
          options={[
            { value: 'details', label: 'Details' },
            {
              value: 'members',
              label: `Members (${form.members?.length ?? 0})`,
            },
          ]}
        />
        <div className="settings-pane">
          {tab === 'details' ? (
            <form className="form mt" onSubmit={save}>
              <label className="field">
                <span className="label">Name</span>
                <input className="input" value={form.name || ''} onChange={set('name')} maxLength={80} required />
              </label>
              <label className="field">
                <span className="label">Short description</span>
                <textarea className="input" rows={3} value={form.description || ''} onChange={set('description')} maxLength={1000} />
              </label>
              {meta.linkLabel && (
                <label className="field">
                  <span className="label">{meta.linkLabel}</span>
                  <input className="input" type="url" value={form.link || ''} onChange={set('link')} placeholder={meta.linkPlaceholder} />
                </label>
              )}
              {project.type !== 'content' && (
                <div className="field">
                  <span className="label">
                    Repository <span className="optional">optional · from the organization</span>
                  </span>
                  <RepoSelect value={form.repo} onChange={(repo) => setForm((f) => ({ ...f, repo }))} />
                </div>
              )}
              <div className="danger-zone">
                <div>
                  <strong>Delete project</strong>
                  <p className="muted small">Removes the project with all its items, tasks, discussions and chat.</p>
                </div>
                <button type="button" className="btn btn-danger-ghost" onClick={() => setConfirmDelete(true)}>
                  <Trash2 size={16} /> Delete
                </button>
              </div>
            </form>
          ) : (
            <div className="mt">
              <p className="muted small mb">Owners and co-owners can always open every project. Choose which contributors work on this one.</p>
              <UserPicker
                className="grow-list"
                users={contributors}
                selected={form.members || []}
                onChange={(members) => setForm((f) => ({ ...f, members }))}
                emptyText="No contributors in the organization yet."
              />
            </div>
          )}
        </div>
      </Modal>
      <ConfirmModal open={confirmDelete} onClose={() => setConfirmDelete(false)} onConfirm={remove} busy={deleting} danger title={`Delete ${project.name}?`} confirmLabel="Delete project">
        This permanently deletes everything in this project. This cannot be undone.
      </ConfirmModal>
    </>
  );
}
