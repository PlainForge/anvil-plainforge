import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { PROJECT_TYPES } from '../lib/constants';
import Modal from './Modal';
import UserPicker from './UserPicker';
import RepoSelect from './RepoSelect';

const blank = { name: '', description: '', link: '', repo: null, members: [] };

export default function CreateProjectModal({ open, onClose }) {
  const { user } = useAuth();
  const { users } = useData();
  const toast = useToast();
  const navigate = useNavigate();
  const [type, setType] = useState(null);
  const [form, setForm] = useState(blank);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setType(null);
      setForm(blank);
    }
  }, [open]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const meta = type ? PROJECT_TYPES[type] : null;
  const contributors = users.filter((u) => u.role === 'contributor');

  const submit = async (e) => {
    e.preventDefault();
    if (!form.name.trim()) return;
    setSaving(true);
    try {
      const data = {
        type,
        name: form.name.trim().slice(0, 80),
        description: form.description.trim().slice(0, 1000),
        members: form.members,
        createdBy: user.uid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (type !== 'content') {
        data.link = form.link.trim();
        data.repo = form.repo?.url?.trim() || '';
        data.repoFullName = form.repo?.url ? form.repo.fullName || '' : '';
      }
      const ref = await addDoc(collection(db, 'projects'), data);
      toast.success(`${data.name} created`);
      onClose();
      navigate(`/projects/${ref.id}`);
    } catch (err) {
      toast.error(err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} title={type ? `New ${meta.label.toLowerCase()}` : 'Create a project'} size="md">
      <AnimatePresence mode="wait" initial={false}>
        {!type ? (
          <motion.div key="pick" className="type-grid" initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -16 }} transition={{ duration: 0.18 }}>
            {Object.entries(PROJECT_TYPES).map(([key, t]) => {
              const Icon = t.icon;
              return (
                <button key={key} className="type-card" onClick={() => setType(key)}>
                  <span className={`type-icon type-${key}`}>
                    <Icon size={22} />
                  </span>
                  <span className="type-text">
                    <strong>{t.label}</strong>
                    <span>{t.blurb}</span>
                  </span>
                  <ChevronRight size={18} className="muted" />
                </button>
              );
            })}
          </motion.div>
        ) : (
          <motion.form key="form" className="form" onSubmit={submit} initial={{ opacity: 0, x: 16 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 16 }} transition={{ duration: 0.18 }}>
            <label className="field">
              <span className="label">{type === 'content' ? 'Content name' : 'Name'}</span>
              <input className="input" value={form.name} onChange={set('name')} maxLength={80} required autoFocus placeholder={type === 'roblox' ? 'e.g. Obby Tycoon' : type === 'webapp' ? 'e.g. Company website' : 'e.g. AI Shorts'} />
            </label>
            <label className="field">
              <span className="label">Short description</span>
              <textarea className="input" rows={3} value={form.description} onChange={set('description')} maxLength={1000} placeholder="What is this project about?" />
            </label>
            {meta.linkLabel && (
              <label className="field">
                <span className="label">{meta.linkLabel}</span>
                <input className="input" type="url" value={form.link} onChange={set('link')} placeholder={meta.linkPlaceholder} />
              </label>
            )}
            {type !== 'content' && (
              <div className="field">
                <span className="label">
                  Repository <span className="optional">optional · from the organization</span>
                </span>
                <RepoSelect value={form.repo} onChange={(repo) => setForm((f) => ({ ...f, repo }))} />
              </div>
            )}
            <div className="field">
              <span className="label">
                Contributors <span className="optional">owners and co-owners always have access</span>
              </span>
              <UserPicker users={contributors} selected={form.members} onChange={(members) => setForm((f) => ({ ...f, members }))} emptyText="No contributors yet. You can add members later." />
            </div>
            <div className="form-actions">
              <button type="button" className="btn btn-ghost" onClick={() => setType(null)}>
                <ChevronLeft size={16} /> Back
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving || !form.name.trim()}>
                {saving ? 'Creating…' : 'Create project'}
              </button>
            </div>
          </motion.form>
        )}
      </AnimatePresence>
    </Modal>
  );
}
