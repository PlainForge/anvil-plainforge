import { useMemo, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router';
import { collection, deleteDoc, doc, orderBy, query } from 'firebase/firestore';
import { CircleCheck, Clock, Copy, ExternalLink, FileX, Film, History, Image as ImageIcon, Layers, Lock, MessageSquareText, Pencil, Plus, Trash2 } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useDocSnapshot, useQuerySnapshot } from '../hooks/useFirestore';
import { driveFileId, driveResourceKey, driveView } from '../lib/drive';
import { formatDate, formatRelative } from '../lib/time';
import ViewHeader from '../components/ViewHeader';
import EmptyState, { CenterSpinner } from '../components/EmptyState';
import Avatar from '../components/Avatar';
import Chat from '../components/Chat';
import SidePanel from '../components/SidePanel';
import MediaPlayer from '../components/MediaPlayer';
import { ConfirmModal } from '../components/Modal';
import { PlatformBadge, Thumbnail } from './ContentLibrary';
import ItemFormModal from './ItemFormModal';
import AddVersionModal from './AddVersionModal';
import { ItemTasks } from './TaskVideos';
import { VoteButtons, VoteCounts, versionStats } from '../components/ItemVotes';

export default function ContentItemDetail() {
  const { projectId, itemId } = useParams();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const { user } = useAuth();
  const { projectById, canAccessProject, isManager, projectsLoading } = useData();
  const lookup = useUserLookup();
  const toast = useToast();
  const project = projectById[projectId];
  const allowed = canAccessProject(project);
  const { data: item, loading } = useDocSnapshot(() => (allowed ? doc(db, 'projects', projectId, 'items', itemId) : null), [projectId, itemId, allowed]);
  const { data: archived } = useQuerySnapshot(
    () => (allowed ? query(collection(db, 'projects', projectId, 'items', itemId, 'versions'), orderBy('number', 'desc')) : null),
    [projectId, itemId, allowed],
  );
  const [editing, setEditing] = useState(false);
  const [addingVersion, setAddingVersion] = useState(false);
  const [removingVersion, setRemovingVersion] = useState(null);
  const [busy, setBusy] = useState(false);
  const back = `/projects/${projectId}?tab=library`;

  // Every version in one list, newest first. The item document itself is the latest version.
  const versions = useMemo(() => {
    if (!item) return [];
    const latest = {
      key: item.id,
      mediaId: item.id,
      number: item.version || 1,
      driveLink: item.driveLink,
      prompt: item.prompt || '',
      createdBy: item.versionBy || item.createdBy,
      createdAt: item.versionAt || item.createdAt,
      latest: true,
    };
    const older = archived
      .filter((v) => v.number < latest.number)
      .map((v) => ({ key: v.id, mediaId: `${item.id}/${v.id}`, number: v.number, driveLink: v.driveLink, prompt: v.prompt || '', createdBy: v.createdBy, createdAt: v.createdAt, latest: false }));
    return [latest, ...older];
  }, [item, archived]);

  if (projectsLoading || (allowed && loading)) return <CenterSpinner />;
  if (!allowed)
    return (
      <div className="view">
        <ViewHeader back="/" title="No access" />
        <EmptyState icon={<Lock size={30} />} title="You can't open this item" />
      </div>
    );
  if (!item)
    return (
      <div className="view">
        <ViewHeader back={back} backLabel={`Back to ${project.name}`} title="Item not found" />
        <EmptyState icon={<FileX size={30} />} title="This item no longer exists" />
      </div>
    );

  const requested = Number(params.get('v'));
  const selected = versions.find((v) => v.number === requested) || versions[0];
  const selectVersion = (v) => setParams(v.latest ? {} : { v: String(v.number) }, { replace: true });

  const fileId = driveFileId(selected.driveLink);
  const driveUrl = fileId ? driveView(fileId, driveResourceKey(selected.driveLink)) : selected.driveLink;
  const author = lookup(item.createdBy);
  const versionAuthor = lookup(selected.createdBy);
  const poster = item.postedBy ? lookup(item.postedBy) : null;
  const canEdit = isManager || item.createdBy === user.uid;
  const isImage = item.kind === 'image';
  const total = versions.length;

  const copyNotes = async () => {
    try {
      await navigator.clipboard.writeText(selected.prompt);
      toast.success('Copied');
    } catch {
      toast.error('Could not copy');
    }
  };

  const removeVersion = async () => {
    setBusy(true);
    try {
      await deleteDoc(doc(db, 'projects', projectId, 'items', itemId, 'versions', removingVersion.key));
      toast.success(`Version ${removingVersion.number} deleted`);
      if (selected.key === removingVersion.key) setParams({}, { replace: true });
      setRemovingVersion(null);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="view">
      <ViewHeader
        back={back}
        backLabel={`Back to ${project.name}`}
        title={item.title}
        subtitle={project.name}
        actions={
          <>
            <button className="btn btn-soft" onClick={() => setAddingVersion(true)} data-tip="Add a new version">
              <Layers size={15} /> <span className="hide-sm">Add version</span>
            </button>
            {canEdit && (
              <button className="btn btn-soft" onClick={() => setEditing(true)} data-tip="Edit">
                <Pencil size={15} /> <span className="hide-sm">Edit</span>
              </button>
            )}
          </>
        }
      />
      <div className="detail-layout">
        <div className="detail-main scroll-area">
          {!selected.latest && (
            <div className="version-banner">
              <History size={16} />
              <span>
                You're viewing <strong>version {selected.number}</strong> of {versions[0].number}.
              </span>
              <button className="btn btn-soft sm" onClick={() => selectVersion(versions[0])}>
                Go to latest
              </button>
            </div>
          )}

          <MediaPlayer key={selected.mediaId} projectId={projectId} item={{ id: selected.mediaId, driveLink: selected.driveLink, kind: item.kind, title: item.title }} />

          <section className="detail-card item-info">
            <div className="item-info-head">
              <div className="detail-badges">
                <PlatformBadge platform={item.platform} />
                <span className="status-chip">
                  {isImage ? <ImageIcon size={13} /> : <Film size={13} />} {isImage ? 'Image' : 'Video'}
                </span>
                <span className={`status-chip version-chip ${selected.latest ? 'latest' : ''}`}>
                  v{selected.number}
                  {selected.latest && total > 1 ? ' · Latest' : ''}
                </span>
              </div>
              <div className="detail-links">
                <VoteButtons key={selected.number} projectId={projectId} itemId={itemId} version={selected.number} />
                <a className="btn btn-soft sm" href={driveUrl} target="_blank" rel="noreferrer">
                  <ExternalLink size={14} /> Open in Drive
                </a>
                {item.postUrl && (
                  <a className="btn btn-soft sm" href={item.postUrl} target="_blank" rel="noreferrer">
                    <ExternalLink size={14} /> View post
                  </a>
                )}
              </div>
            </div>

            <div className="props">
              <div className={`prop ${item.posted ? 'is-posted' : ''}`}>
                <span className="prop-label">Status</span>
                <span className="prop-value">
                  {item.posted ? <CircleCheck size={15} className="text-success" /> : <Clock size={15} />}
                  {item.posted ? `Posted${item.postedDate ? ` ${formatDate(item.postedDate)}` : ''}` : 'Not posted yet'}
                </span>
                {poster && (
                  <span className="prop-sub">
                    <Avatar user={poster} size={16} /> by {poster.displayName}
                  </span>
                )}
              </div>
              <div className="prop">
                <span className="prop-label">Added</span>
                <span className="prop-value">
                  <Avatar user={author} size={20} /> {author.displayName}
                </span>
                <span className="prop-sub">{formatRelative(item.createdAt)}</span>
              </div>
              <div className="prop">
                <span className="prop-label">{selected.latest ? 'Current version' : 'This version'}</span>
                <span className="prop-value">
                  <Avatar user={versionAuthor} size={20} /> v{selected.number} by {versionAuthor.displayName}
                </span>
                <span className="prop-sub">{formatRelative(selected.createdAt)}</span>
              </div>
            </div>

            <div className="notes-box">
              <div className="notes-head">
                <span className="label">Notes / Prompt</span>
                {total > 1 && <span className="notes-version">v{selected.number}</span>}
                {selected.prompt && (
                  <button className="btn btn-ghost sm" onClick={copyNotes}>
                    <Copy size={14} /> Copy
                  </button>
                )}
              </div>
              {selected.prompt ? <p className="notes-text">{selected.prompt}</p> : <p className="notes-empty">No notes for this version.</p>}
            </div>
          </section>

          <ItemTasks projectId={projectId} itemId={itemId} />

          <section className="detail-card versions-card">
            <div className="card-head">
              <h3>
                Versions <span className="count-pill">{total}</span>
              </h3>
              <button className="btn btn-soft sm" onClick={() => setAddingVersion(true)}>
                <Plus size={14} /> Add version
              </button>
            </div>
            <div className="version-list">
              {versions.map((v) => {
                const by = lookup(v.createdBy);
                return (
                  <div key={v.key} className={`version-row ${v.key === selected.key ? 'selected' : ''}`}>
                    <button className="version-main" onClick={() => selectVersion(v)} aria-current={v.key === selected.key ? 'true' : undefined}>
                      <span className="version-thumb">
                        <Thumbnail link={v.driveLink} kind={item.kind} projectId={projectId} itemId={v.mediaId} />
                      </span>
                      <span className="version-text">
                        <span className="version-title">
                          Version {v.number}
                          {v.latest && <span className="latest-tag">Latest</span>}
                        </span>
                        <span className="version-notes">{v.prompt || 'No notes'}</span>
                        <span className="version-meta">
                          <Avatar user={by} size={16} /> {by.displayName} · {formatRelative(v.createdAt)}
                          <VoteCounts stats={versionStats(item, v.number)} />
                        </span>
                      </span>
                    </button>
                    {!v.latest && canEdit && (
                      <button className="btn-icon sm version-delete" onClick={() => setRemovingVersion(v)} aria-label={`Delete version ${v.number}`} data-tip="Delete this version">
                        <Trash2 size={15} />
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </div>
        <SidePanel title="Discussion" icon={MessageSquareText} storageKey="discussion">
          <Chat path={['projects', projectId, 'items', itemId, 'comments']} placeholder="Add to the discussion…" emptyTitle="No comments yet" emptyText="Discuss this item with the team." />
        </SidePanel>
      </div>
      <ItemFormModal open={editing} onClose={() => setEditing(false)} project={project} item={item} onDeleted={() => navigate(back)} />
      <AddVersionModal open={addingVersion} onClose={() => setAddingVersion(false)} project={project} item={item} onAdded={() => setParams({}, { replace: true })} />
      <ConfirmModal
        open={!!removingVersion}
        onClose={() => setRemovingVersion(null)}
        onConfirm={removeVersion}
        busy={busy}
        danger
        title={`Delete version ${removingVersion?.number}?`}
        confirmLabel="Delete version"
      >
        The version is removed from this item. The file in Google Drive is not affected.
      </ConfirmModal>
    </div>
  );
}
