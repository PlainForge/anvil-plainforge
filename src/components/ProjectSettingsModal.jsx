import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { Check, CircleCheck, CircleX, RefreshCw, Stethoscope, Trash2 } from 'lucide-react';
import { PROJECT_TYPES } from '../lib/constants';
import { isManagerRole } from '../lib/roles';
import { PROJECT_COLORS, PROJECT_ICONS } from '../lib/projectLook';
import ProjectIcon from './ProjectIcon';
import { ProjectMemberGroups } from './ProjectMembers';
import { formatRelative } from '../lib/time';
import { callables, db } from '../firebase';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import Modal, { ConfirmModal } from './Modal';
import Segmented from './Segmented';
import UserPicker from './UserPicker';
import ProjectExtraFields, { extraDataFrom, extraFormFrom, extraFormInvalid } from './ProjectExtraFields';
import { GitHubIcon } from './Icons';

export default function ProjectSettingsModal({ open, onClose, project, initialTab = 'details' }) {
  const { users } = useData();
  const toast = useToast();
  const navigate = useNavigate();
  const [tab, setTab] = useState(initialTab);
  const [form, setForm] = useState({});
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [status, setStatus] = useState(null); // null | 'loading' | result

  useEffect(() => {
    if (open) {
      setTab(initialTab);
      setForm({
        name: project.name || '',
        description: project.description || '',
        members: project.members || [],
        icon: project.icon || '',
        color: project.color || '',
        ...extraFormFrom(project),
      });
    }
    // Reset only when the modal opens so live updates don't clobber edits in progress.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  const linkedRepo = project.repoFullName || project.repo;
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const contributors = users.filter((u) => u.role === 'contributor');
  const managers = users.filter((u) => isManagerRole(u.role) && !u.removed);
  const TypeIcon = PROJECT_TYPES[project.type]?.icon;

  const save = async (e) => {
    e?.preventDefault();
    if (!form.name?.trim() || extraFormInvalid(project.type, form)) return;
    setSaving(true);
    try {
      const data = {
        name: form.name.trim().slice(0, 80),
        description: form.description.trim().slice(0, 1000),
        members: form.members,
        icon: form.icon || '',
        color: form.color || '',
        updatedAt: serverTimestamp(),
        ...extraDataFrom(project.type, form),
      };
      await updateDoc(doc(db, 'projects', project.id), data);
      toast.success('Project updated');
      onClose();
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  const syncIssues = async () => {
    setSyncing(true);
    try {
      const { data } = await callables.syncRepoIssues({ projectId: project.id });
      toast.success(data.created ? `Imported ${data.created} open ${data.created === 1 ? 'issue' : 'issues'}` : 'Every open issue already has a task');
    } catch (err) {
      toast.error(err);
    } finally {
      setSyncing(false);
    }
  };

  const checkSync = async () => {
    setStatus('loading');
    try {
      const { data } = await callables.githubSyncStatus({ projectId: project.id });
      setStatus(data);
    } catch (err) {
      setStatus(null);
      toast.error(err);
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
            <button className="btn btn-primary" onClick={save} disabled={saving || !form.name?.trim() || (form.features && extraFormInvalid(project.type, form))}>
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
              label: `Members (${managers.length + (form.members?.length ?? 0)})`,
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
              <div className="field">
                <span className="label">Icon and color</span>
                <div className="look-picker">
                  <div className="look-preview">
                    <ProjectIcon project={{ ...project, icon: form.icon, color: form.color }} size={20} className="lg" />
                    <span className="muted small">Shown in the navigation bar and across the app.</span>
                  </div>
                  <div className="look-icons" role="radiogroup" aria-label="Icon">
                    <button type="button" role="radio" aria-checked={!form.icon || PROJECT_ICONS[form.icon] === TypeIcon} className={`look-icon ${!form.icon || PROJECT_ICONS[form.icon] === TypeIcon ? 'on' : ''}`} onClick={() => setForm((f) => ({ ...f, icon: '' }))} data-tip={`Default (${PROJECT_TYPES[project.type]?.label})`}>
                      {TypeIcon && <TypeIcon size={16} />}
                    </button>
                    {Object.entries(PROJECT_ICONS).filter(([, Icon]) => Icon !== TypeIcon).map(([key, Icon]) => (
                      <button key={key} type="button" role="radio" aria-checked={form.icon === key} aria-label={key} className={`look-icon ${form.icon === key ? 'on' : ''}`} onClick={() => setForm((f) => ({ ...f, icon: key }))}>
                        <Icon size={16} />
                      </button>
                    ))}
                  </div>
                  <div className="look-colors" role="radiogroup" aria-label="Color">
                    <button type="button" role="radio" aria-checked={!form.color} className={`look-swatch default type-${project.type} ${!form.color ? 'on' : ''}`} onClick={() => setForm((f) => ({ ...f, color: '' }))} data-tip="Default color">
                      {!form.color && <Check size={13} strokeWidth={3} />}
                    </button>
                    {PROJECT_COLORS.map((c) => (
                      <button key={c} type="button" role="radio" aria-checked={form.color === c} aria-label={c} className={`look-swatch ${form.color === c ? 'on' : ''}`} style={{ background: c }} onClick={() => setForm((f) => ({ ...f, color: c }))}>
                        {form.color === c && <Check size={13} strokeWidth={3} />}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
              {form.features && <ProjectExtraFields type={project.type} form={form} setForm={setForm} />}
              {linkedRepo && (
                <div className="manage-row sync-row">
                  <div>
                    <strong>
                      <GitHubIcon size={14} /> GitHub issues
                    </strong>
                    <p className="muted small">New issues become tasks automatically. Import the open issues that don't have a task yet.</p>
                  </div>
                  <span className="row-actions">
                    <button type="button" className="btn btn-ghost sm" onClick={checkSync} disabled={status === 'loading'}>
                      <Stethoscope size={14} /> {status === 'loading' ? 'Checking…' : 'Check sync'}
                    </button>
                    <button type="button" className="btn btn-soft sm" onClick={syncIssues} disabled={syncing}>
                      <RefreshCw size={14} className={syncing ? 'spin' : ''} /> {syncing ? 'Importing…' : 'Import open issues'}
                    </button>
                  </span>
                </div>
              )}
              {status && status !== 'loading' && (
                <div className="sync-check">
                  {status.checks.map((c) => (
                    <div key={c.label} className={`sync-step ${c.ok ? 'ok' : 'bad'}`}>
                      {c.ok ? <CircleCheck size={16} /> : <CircleX size={16} />}
                      <span>
                        <strong>{c.label}</strong>
                        {c.detail && <span className="muted small block">{c.detail}</span>}
                      </span>
                    </div>
                  ))}
                  {status.last && (
                    <p className="muted small">
                      Last event received {formatRelative(status.last.at)}: {status.last.event}
                      {status.last.action ? ` · ${status.last.action}` : ''}
                      {status.last.repo ? ` in ${status.last.repo}` : ''} → {status.last.result}
                    </p>
                  )}
                  {status.recent?.length > 0 && (
                    <p className="muted small">
                      Recent deliveries: {status.recent.slice(0, 5).map((d) => `${d.event}${d.action ? `.${d.action}` : ''} (${d.status})`).join(', ')}
                    </p>
                  )}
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
              <ProjectMemberGroups managers={managers} />
              <h4 className="member-group-head">
                Contributors <span className="count-pill">{form.members?.length ?? 0}</span>
              </h4>
              <p className="muted small mb">Choose which contributors work on this project.</p>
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
