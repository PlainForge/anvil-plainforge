import { useEffect, useRef, useState } from 'react';
import { addDoc, collection, doc, getDocs, serverTimestamp, updateDoc, writeBatch } from 'firebase/firestore';
import { CloudUpload, Film, FolderOpen, Image as ImageIcon, Trash2, X } from 'lucide-react';
import { useDriveUpload } from '../hooks/useDriveUpload';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { PLATFORMS } from '../lib/constants';
import { driveFileId, driveFolderId } from '../lib/drive';
import DriveFolderPicker from '../components/DriveFolderPicker';
import { todayISO } from '../lib/time';
import Modal, { ConfirmModal } from '../components/Modal';
import Segmented from '../components/Segmented';
import Select, { ColorDot } from '../components/Select';
import DatePicker from '../components/DatePicker';
import { Thumbnail } from './ContentLibrary';

const empty = { title: '', kind: 'video', driveLink: '', platform: 'youtube', posted: false, postedDate: '', postUrl: '', prompt: '' };

export default function ItemFormModal({ open, onClose, project, item, onDeleted }) {
  const { user } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState(empty);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const hasFolder = !!driveFolderId(project.driveFolder);
  const upload = useDriveUpload(project.id);
  const fileRef = useRef(null);

  const uploadFile = async (file) => {
    if (!file) return;
    if (!/^(video|image)\//.test(file.type)) {
      toast.error('Choose a video or an image.');
      return;
    }
    const done = await upload.start(file);
    if (done) {
      pickFromDrive({ link: done.link, name: done.name, kind: done.mimeType.startsWith('image/') ? 'image' : 'video' });
      toast.success('Uploaded to the Drive folder');
    }
  };

  const pickFromDrive = ({ link, name, kind }) => {
    setForm((f) => ({ ...f, driveLink: link, kind, title: f.title.trim() ? f.title : name.replace(/\.[^.]+$/, '').slice(0, 140) }));
    setBrowsing(false);
  };

  useEffect(() => {
    if (open) setForm(item ? { ...empty, ...item } : empty);
    if (!open) upload.cancel();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const fileId = driveFileId(form.driveLink);
  const linkInvalid = form.driveLink.trim() && !fileId;

  const save = async (e) => {
    e?.preventDefault();
    if (!form.title.trim() || !form.driveLink.trim() || linkInvalid) return;
    setSaving(true);
    try {
      const data = {
        title: form.title.trim().slice(0, 140),
        kind: form.kind,
        driveLink: form.driveLink.trim(),
        platform: form.platform,
        posted: form.posted,
        postedDate: form.posted ? form.postedDate || todayISO() : null,
        postedBy: form.posted ? (item?.posted && item.postedBy ? item.postedBy : user.uid) : null,
        postUrl: form.posted ? form.postUrl.trim() : '',
        prompt: form.prompt.trim().slice(0, 8000),
        updatedAt: serverTimestamp(),
      };
      if (item) {
        await updateDoc(doc(db, 'projects', project.id, 'items', item.id), data);
        toast.success('Saved');
      } else {
        await addDoc(collection(db, 'projects', project.id, 'items'), { ...data, createdBy: user.uid, createdAt: serverTimestamp() });
        toast.success('Video added');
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
      // Remove earlier versions together with the item.
      const itemRef = doc(db, 'projects', project.id, 'items', item.id);
      const versions = await getDocs(collection(itemRef, 'versions'));
      const batch = writeBatch(db);
      versions.forEach((v) => batch.delete(v.ref));
      batch.delete(itemRef);
      await batch.commit();
      toast.success('Deleted');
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
        title={item ? 'Edit item' : 'Add video'}
        size="lg"
        footer={
          <>
            {item && (
              <button className="btn btn-danger-ghost mr-auto" onClick={() => setConfirmDelete(true)} disabled={saving}>
                <Trash2 size={16} /> Delete
              </button>
            )}
            <button className="btn btn-ghost" onClick={onClose}>
              Cancel
            </button>
            <button className="btn btn-primary" onClick={save} disabled={saving || upload.uploading || !form.title.trim() || !form.driveLink.trim() || linkInvalid}>
              {saving ? 'Saving…' : item ? 'Save changes' : 'Add'}
            </button>
          </>
        }
      >
        <form className="item-form" onSubmit={save}>
          <div className="item-form-preview">
            <div className="media-thumb">
              <Thumbnail key={fileId} link={form.driveLink} kind={form.kind} />
            </div>
            <p className="muted small">{fileId ? 'Preview from Google Drive. Make sure the file is shared with the team.' : 'Paste a Google Drive link to see a preview.'}</p>
          </div>
          <div className="form">
            <label className="field">
              <span className="label">Title</span>
              <input className="input" value={form.title} onChange={set('title')} maxLength={140} required autoFocus />
            </label>
            <div className="field">
              <span className="label">Type</span>
              <Segmented
                value={form.kind}
                onChange={(kind) => setForm((f) => ({ ...f, kind }))}
                options={[
                  { value: 'video', label: 'Video', icon: Film },
                  { value: 'image', label: 'Image', icon: ImageIcon },
                ]}
              />
            </div>
            <div className="field">
              <span className="label label-row">
                Google Drive link
                {hasFolder && (
                  <span className="row-actions">
                    <button type="button" className="btn btn-soft sm" onClick={() => fileRef.current?.click()} disabled={upload.uploading} data-tip="Upload a video or image from this device into the project's Drive folder">
                      <CloudUpload size={14} /> Upload
                    </button>
                    <button type="button" className="btn btn-soft sm" onClick={() => setBrowsing(true)} disabled={upload.uploading}>
                      <FolderOpen size={14} /> Choose from folder
                    </button>
                  </span>
                )}
              </span>
              {hasFolder && (
                <input
                  ref={fileRef}
                  type="file"
                  accept="video/*,image/*"
                  hidden
                  onChange={(e) => {
                    uploadFile(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
              )}
              {upload.state && (
                <div className={`upload-progress ${upload.state.error ? 'failed' : ''}`} role="status">
                  <CloudUpload size={16} />
                  <span className="grow min0">
                    <span className="upload-name">{upload.state.error ? `Couldn't upload ${upload.state.name}` : `Uploading ${upload.state.name}`}</span>
                    {upload.state.error ? (
                      <span className="small upload-error">{upload.state.error}</span>
                    ) : (
                      <span className="upload-bar">
                        <span style={{ width: `${Math.max(2, (upload.state.sent / upload.state.size) * 100)}%` }} />
                      </span>
                    )}
                  </span>
                  {!upload.state.error && <span className="small muted">{Math.floor((upload.state.sent / upload.state.size) * 100)}%</span>}
                  <button type="button" className="btn-icon sm" onClick={upload.state.error ? upload.clear : upload.cancel} aria-label={upload.state.error ? 'Dismiss' : 'Cancel upload'} data-tip={upload.state.error ? 'Dismiss' : 'Cancel upload'}>
                    <X size={14} />
                  </button>
                </div>
              )}
              <input className={`input ${linkInvalid ? 'invalid' : ''}`} type="url" value={form.driveLink} onChange={set('driveLink')} placeholder="https://drive.google.com/file/d/…/view" required aria-label="Google Drive link" />
              {linkInvalid && <span className="field-error">That doesn't look like a Google Drive file link.</span>}
            </div>
            <div className="field">
              <span className="label">Social media platform</span>
              <Select
                value={form.platform}
                onChange={(platform) => setForm((f) => ({ ...f, platform }))}
                ariaLabel="Social media platform"
                options={Object.entries(PLATFORMS).map(([k, p]) => ({ value: k, label: p.label, icon: <ColorDot color={p.color} /> }))}
              />
            </div>
            <div className="field">
              <span className="label">Posted</span>
              <Segmented
                value={form.posted ? 'yes' : 'no'}
                onChange={(v) => setForm((f) => ({ ...f, posted: v === 'yes', postedDate: v === 'yes' ? f.postedDate || todayISO() : f.postedDate }))}
                options={[
                  { value: 'no', label: 'No' },
                  { value: 'yes', label: 'Yes' },
                ]}
              />
            </div>
            {form.posted && (
              <div className="field-row">
                <div className="field">
                  <span className="label">Posted on</span>
                  <DatePicker value={form.postedDate || ''} onChange={(postedDate) => setForm((f) => ({ ...f, postedDate: postedDate || todayISO() }))} clearable={false} ariaLabel="Posted on" />
                </div>
                <label className="field grow">
                  <span className="label">
                    Post link <span className="optional">optional</span>
                  </span>
                  <input className="input" type="url" value={form.postUrl || ''} onChange={set('postUrl')} placeholder="https://youtube.com/shorts/…" />
                </label>
              </div>
            )}
            <label className="field">
              <span className="label">
                Notes / Prompt <span className="optional">optional</span>
              </span>
              <textarea className="input" rows={4} value={form.prompt} onChange={set('prompt')} placeholder="Notes about this version, or the prompt used to generate it" />
            </label>
          </div>
        </form>
      </Modal>
      {hasFolder && <DriveFolderPicker open={browsing} onClose={() => setBrowsing(false)} projectId={project.id} onPick={pickFromDrive} />}
      <ConfirmModal open={confirmDelete} onClose={() => setConfirmDelete(false)} onConfirm={remove} busy={saving} danger title="Delete this item?" confirmLabel="Delete">
        “{item?.title}” and its discussion will be removed from the library. The file in Google Drive is not affected.
      </ConfirmModal>
    </>
  );
}
