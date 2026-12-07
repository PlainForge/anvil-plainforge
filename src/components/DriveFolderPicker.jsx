import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, ExternalLink, FileQuestion, Film, Folder, Image as ImageIcon, RefreshCw, Upload } from 'lucide-react';
import { callables } from '../firebase';
import { errorMessage } from '../lib/errors';
import { mediaUrl } from '../lib/media';
import { formatRelative } from '../lib/time';
import Modal from './Modal';
import SearchInput from './SearchInput';
import { Spinner } from './EmptyState';

const kindOf = (mime = '') => (mime.startsWith('image/') ? 'image' : mime.startsWith('video/') ? 'video' : 'other');

function FileThumb({ file }) {
  const [failed, setFailed] = useState(false);
  const kind = kindOf(file.mimeType);
  if (file.isFolder) return <span className="drive-thumb icon"><Folder size={26} /></span>;
  if (!file.token || failed)
    return (
      <span className="drive-thumb icon">
        {kind === 'image' ? <ImageIcon size={24} /> : kind === 'video' ? <Film size={24} /> : <FileQuestion size={24} />}
      </span>
    );
  return (
    <span className="drive-thumb">
      <img src={mediaUrl(file.token, 'thumb', 320)} alt="" loading="lazy" onError={() => setFailed(true)} />
      {kind === 'video' && <span className="drive-kind"><Film size={11} /></span>}
    </span>
  );
}

/**
 * Browses the project's linked Google Drive folder inside the app.
 * `onPick({ link, name, kind })` receives the chosen video or image.
 * "Upload in Drive" opens the current folder in Drive (uploading happens there); "Refresh" picks up new files.
 */
export default function DriveFolderPicker({ open, onClose, projectId, onPick }) {
  const [folderId, setFolderId] = useState(null);
  const [state, setState] = useState({ loading: false, error: null, data: null });
  const [search, setSearch] = useState('');

  const load = useCallback(
    async (id) => {
      setState((s) => ({ ...s, loading: true, error: null }));
      try {
        const { data } = await callables.listDriveFolder({ projectId, folderId: id || undefined });
        setState({ loading: false, error: null, data });
      } catch (err) {
        setState({ loading: false, error: errorMessage(err), data: null });
      }
    },
    [projectId],
  );

  useEffect(() => {
    if (!open) return;
    setSearch('');
    load(folderId);
  }, [open, folderId, load]);

  // Coming back from the Drive tab after uploading: show the new files.
  useEffect(() => {
    if (!open) return undefined;
    const onVisible = () => document.visibilityState === 'visible' && load(folderId);
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [open, folderId, load]);

  const { data, loading, error } = state;
  const q = search.trim().toLowerCase();
  const files = (data?.files || []).filter((f) => !q || f.name.toLowerCase().includes(q));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Choose from Google Drive"
      size="lg"
      footer={
        <>
          {data?.folder?.url && (
            <a className="btn btn-soft mr-auto" href={data.folder.url} target="_blank" rel="noreferrer">
              <Upload size={15} /> Upload in Drive
            </a>
          )}
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
        </>
      }
    >
      <div className="drive-picker">
        <div className="drive-bar">
          <nav className="drive-trail" aria-label="Folder path">
            {(data?.trail || []).map((t, i, all) => (
              <span key={t.id} className="drive-crumb">
                {i > 0 && <ChevronRight size={13} className="muted" />}
                <button type="button" className="btn btn-ghost sm" disabled={i === all.length - 1} onClick={() => setFolderId(i === 0 ? null : t.id)}>
                  {i === 0 && <Folder size={14} />} {t.name}
                </button>
              </span>
            ))}
          </nav>
          <button type="button" className="btn-icon sm" onClick={() => load(folderId)} disabled={loading} aria-label="Refresh" data-tip="Refresh">
            <RefreshCw size={15} className={loading ? 'spin' : ''} />
          </button>
        </div>
        {data?.files?.length > 8 && <SearchInput value={search} onChange={setSearch} placeholder="Search this folder…" />}

        {error ? (
          <div className="drive-status">
            <p>{error}</p>
            <button className="btn btn-soft sm" onClick={() => load(folderId)}>
              Try again
            </button>
          </div>
        ) : !data ? (
          <div className="drive-status">
            <Spinner size={20} /> Loading the folder…
          </div>
        ) : files.length === 0 ? (
          <div className="drive-status">
            <p>{q ? 'No files match.' : 'This folder is empty. Upload in Drive, then come back. The list refreshes on its own.'}</p>
            {data.folder?.url && !q && (
              <a className="btn btn-soft sm" href={data.folder.url} target="_blank" rel="noreferrer">
                <ExternalLink size={14} /> Open folder in Drive
              </a>
            )}
          </div>
        ) : (
          <div className="drive-grid">
            {files.map((f) => {
              const kind = kindOf(f.mimeType);
              const pickable = f.isFolder || kind !== 'other';
              return (
                <button
                  key={f.id}
                  type="button"
                  className={`drive-file ${f.isFolder ? 'folder' : ''}`}
                  disabled={!pickable}
                  data-tip={f.name}
                  onClick={() => (f.isFolder ? setFolderId(f.id) : onPick({ link: f.link, name: f.name, kind: kind === 'image' ? 'image' : 'video' }))}
                >
                  <FileThumb file={f} />
                  <span className="drive-name">{f.name}</span>
                  <span className="drive-meta">{f.isFolder ? 'Folder' : formatRelative(f.modifiedTime)}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}
