import { useEffect, useState } from 'react';
import { collection, doc, serverTimestamp, writeBatch } from 'firebase/firestore';
import { Film, FolderOpen, Image as ImageIcon } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../context/ToastContext';
import { driveFileId, driveFolderId } from '../lib/drive';
import DriveFolderPicker from '../components/DriveFolderPicker';
import Modal from '../components/Modal';
import { PlatformBadge, Thumbnail } from './ContentLibrary';

/**
 * Adds a new version of a content item: same title, type and platform, new Drive link and notes.
 * The current version is archived to items/{id}/versions and the item becomes the new version.
 */
export default function AddVersionModal({ open, onClose, project, item, onAdded }) {
  const { user } = useAuth();
  const toast = useToast();
  const [form, setForm] = useState({ driveLink: '', prompt: '' });
  const [saving, setSaving] = useState(false);
  const [browsing, setBrowsing] = useState(false);
  const hasFolder = !!driveFolderId(project.driveFolder);

  useEffect(() => {
    if (open) setForm({ driveLink: '', prompt: '' });
  }, [open]);

  const current = item.version || 1;
  const next = current + 1;
  const fileId = driveFileId(form.driveLink);
  const linkInvalid = form.driveLink.trim() && !fileId;
  const sameLink = fileId && fileId === driveFileId(item.driveLink);
  const isImage = item.kind === 'image';

  const save = async (e) => {
    e?.preventDefault();
    if (!fileId || sameLink) return;
    setSaving(true);
    try {
      const itemRef = doc(db, 'projects', project.id, 'items', item.id);
      const batch = writeBatch(db);
      batch.set(doc(collection(itemRef, 'versions')), {
        number: current,
        driveLink: item.driveLink,
        prompt: item.prompt || '',
        createdBy: item.versionBy || item.createdBy,
        createdAt: item.versionAt || item.createdAt || null,
        archivedBy: user.uid,
        archivedAt: serverTimestamp(),
      });
      batch.update(itemRef, {
        driveLink: form.driveLink.trim(),
        prompt: form.prompt.trim().slice(0, 8000),
        version: next,
        versionBy: user.uid,
        versionAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      await batch.commit();
      toast.success(`Version ${next} added`);
      onClose();
      onAdded?.(next);
    } catch (err) {
      toast.error(err?.code === 'permission-denied' ? 'Someone else just added a version. Reload and try again.' : err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Add version ${next}`}
      size="lg"
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={save} disabled={saving || !fileId || sameLink}>
            {saving ? 'Saving…' : `Add version ${next}`}
          </button>
        </>
      }
    >
      <form className="item-form" onSubmit={save}>
        <div className="item-form-preview">
          <div className="media-thumb">
            <Thumbnail key={fileId} link={form.driveLink} kind={item.kind} />
          </div>
          <p className="muted small">{fileId ? 'Preview of the new version.' : 'Paste the Google Drive link of the new version to see a preview.'}</p>
        </div>
        <div className="form">
          <div className="version-of">
            <span className="label">New version of</span>
            <strong className="version-of-title">{item.title}</strong>
            <div className="detail-badges">
              <PlatformBadge platform={item.platform} />
              <span className="status-chip">
                {isImage ? <ImageIcon size={13} /> : <Film size={13} />} {isImage ? 'Image' : 'Video'}
              </span>
              <span className="status-chip">Currently v{current}</span>
            </div>
            <p className="muted small">Title, type and platform stay the same. Earlier versions stay available on the item's page.</p>
          </div>
          <div className="field">
            <span className="label label-row">
              Google Drive link
              {hasFolder && (
                <button type="button" className="btn btn-soft sm" onClick={() => setBrowsing(true)}>
                  <FolderOpen size={14} /> Choose from folder
                </button>
              )}
            </span>
            <input
              aria-label="Google Drive link"
              className={`input ${linkInvalid || sameLink ? 'invalid' : ''}`}
              type="url"
              value={form.driveLink}
              onChange={(e) => setForm((f) => ({ ...f, driveLink: e.target.value }))}
              placeholder="https://drive.google.com/file/d/…/view"
              required
              autoFocus
            />
            {linkInvalid && <span className="field-error">That doesn't look like a Google Drive file link.</span>}
            {sameLink && <span className="field-error">This is the same file as the current version.</span>}
          </div>
          <label className="field">
            <span className="label">
              Notes / Prompt <span className="optional">optional</span>
            </span>
            <textarea
              className="input"
              rows={5}
              value={form.prompt}
              onChange={(e) => setForm((f) => ({ ...f, prompt: e.target.value }))}
              placeholder="What changed in this version, or the prompt used to generate it"
            />
          </label>
        </div>
      </form>
      {hasFolder && (
        <DriveFolderPicker
          open={browsing}
          onClose={() => setBrowsing(false)}
          projectId={project.id}
          onPick={({ link }) => {
            setForm((f) => ({ ...f, driveLink: link }));
            setBrowsing(false);
          }}
        />
      )}
    </Modal>
  );
}
