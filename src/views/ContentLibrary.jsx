import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { collection, orderBy, query } from 'firebase/firestore';
import { ArrowDownUp, CircleCheck, Clock, Film, FolderOpen, Image as ImageIcon, Layers, Pencil, Play, Plus, X } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useQuerySnapshot } from '../hooks/useFirestore';
import { PLATFORMS } from '../lib/constants';
import { driveFileId, driveFolderId, driveFolderUrl, driveResourceKey, driveThumbnail } from '../lib/drive';
import { formatDate, formatRelative } from '../lib/time';
import { mediaUrl, useMediaToken } from '../lib/media';
import SearchInput from '../components/SearchInput';
import EmptyState, { CenterSpinner } from '../components/EmptyState';
import Avatar from '../components/Avatar';
import Select, { ColorDot } from '../components/Select';
import ItemFormModal from './ItemFormModal';
import { VoteCounts, versionStats } from '../components/ItemVotes';

/**
 * Drive thumbnail. Tries Drive's public thumbnail first; if that fails and the item is known
 * (projectId + itemId), falls back to the app's media proxy, then to an icon.
 */
export function Thumbnail({ link, kind, large = false, projectId, itemId }) {
  const [stage, setStage] = useState(0); // 0 direct, 1 proxy, 2 icon
  const id = driveFileId(link);
  const canProxy = !!(projectId && itemId);
  const { token, failed } = useMediaToken(projectId, itemId ? { id: itemId, driveLink: link } : null, stage === 1);
  const width = large ? 1280 : 640;

  if (!id || stage === 2 || (stage === 1 && failed))
    return (
      <div className="thumb-fallback">
        {kind === 'image' ? <ImageIcon size={large ? 40 : 28} /> : <Film size={large ? 40 : 28} />}
      </div>
    );
  if (stage === 1 && !token) return <div className="thumb-fallback thumb-loading" />;
  const src = stage === 0 ? driveThumbnail(id, width, driveResourceKey(link)) : mediaUrl(token, 'thumb', width);
  return <img key={stage} className="thumb-img" src={src} alt="" loading="lazy" referrerPolicy="no-referrer" onError={() => setStage((s) => (s === 0 && canProxy ? 1 : 2))} />;
}

export function PlatformBadge({ platform }) {
  const p = PLATFORMS[platform] || PLATFORMS.other;
  return (
    <span className="platform-badge" style={{ '--pc': p.color }}>
      {p.label}
    </span>
  );
}

export default function ContentLibrary({ project }) {
  const { user } = useAuth();
  const { isManager } = useData();
  const lookup = useUserLookup();
  const navigate = useNavigate();
  const { data: items, loading } = useQuerySnapshot(
    () => query(collection(db, 'projects', project.id, 'items'), orderBy('createdAt', 'desc')),
    [project.id],
  );
  const [search, setSearch] = useState('');
  const [filters, setFilters] = useState({ platform: 'all', posted: 'all', kind: 'all', who: 'all', sort: 'newest' });
  const [editing, setEditing] = useState(null); // null | 'new' | item

  const setFilter = (k) => (v) => setFilters((f) => ({ ...f, [k]: v }));
  const clearFilters = () => setFilters((f) => ({ ...f, platform: 'all', posted: 'all', kind: 'all', who: 'all' }));
  const activeFilterCount = ['platform', 'posted', 'kind', 'who'].filter((k) => filters[k] !== 'all').length;

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = items.filter((it) => {
      if (filters.platform !== 'all' && it.platform !== filters.platform) return false;
      if (filters.posted === 'posted' && !it.posted) return false;
      if (filters.posted === 'unposted' && it.posted) return false;
      if (filters.kind !== 'all' && (it.kind || 'video') !== filters.kind) return false;
      if (filters.who === 'mine' && it.createdBy !== user.uid) return false;
      if (!q) return true;
      return [it.title, it.prompt, lookup(it.createdBy).displayName, PLATFORMS[it.platform]?.label].some((s) => s?.toLowerCase().includes(q));
    });
    if (filters.sort === 'oldest') list = [...list].reverse();
    if (filters.sort === 'title') list = [...list].sort((a, b) => a.title.localeCompare(b.title));
    return list;
  }, [items, search, filters, user.uid, lookup]);

  const canEdit = (it) => isManager || it.createdBy === user.uid;

  return (
    <div className="library">
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search titles, notes, people…" />
        {driveFolderId(project.driveFolder) && (
          <a className="btn btn-soft" href={driveFolderUrl(driveFolderId(project.driveFolder))} target="_blank" rel="noreferrer" data-tip="Open the project's Drive folder to upload">
            <FolderOpen size={16} />
            <span className="hide-sm">Drive folder</span>
          </a>
        )}
        <button className="btn btn-primary" onClick={() => setEditing('new')}>
          <Plus size={16} />
          <span className="hide-sm">Add video</span>
        </button>
      </div>

      <div className="filter-chips">
        <Select
          variant="chip"
          label="Platform"
          defaultValue="all"
          value={filters.platform}
          onChange={setFilter('platform')}
          options={[
            { value: 'all', label: 'All platforms' },
            { divider: true },
            ...Object.entries(PLATFORMS).map(([k, p]) => ({ value: k, label: p.label, icon: <ColorDot color={p.color} /> })),
          ]}
        />
        <Select
          variant="chip"
          label="Status"
          defaultValue="all"
          value={filters.posted}
          onChange={setFilter('posted')}
          options={[
            { value: 'all', label: 'Any status' },
            { value: 'posted', label: 'Posted', icon: <CircleCheck size={15} className="text-success" /> },
            { value: 'unposted', label: 'Not posted', icon: <Clock size={15} /> },
          ]}
        />
        <Select
          variant="chip"
          label="Type"
          defaultValue="all"
          value={filters.kind}
          onChange={setFilter('kind')}
          options={[
            { value: 'all', label: 'Videos & images' },
            { value: 'video', label: 'Videos', icon: <Film size={15} /> },
            { value: 'image', label: 'Images', icon: <ImageIcon size={15} /> },
          ]}
        />
        <Select
          variant="chip"
          label="Added by"
          defaultValue="all"
          value={filters.who}
          onChange={setFilter('who')}
          options={[
            { value: 'all', label: 'Anyone' },
            { value: 'mine', label: 'Added by me', icon: <Avatar user={lookup(user.uid)} size={18} /> },
          ]}
        />
        <AnimatePresence initial={false}>
          {activeFilterCount > 0 && (
            <motion.button
              className="chip-clear"
              onClick={clearFilters}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ duration: 0.15 }}
            >
              <X size={13} strokeWidth={2.5} /> Clear
            </motion.button>
          )}
        </AnimatePresence>
        <span className="chips-spacer" />
        <span className="result-count">
          {visible.length} {visible.length === 1 ? 'item' : 'items'}
        </span>
        <Select
          variant="chip"
          icon={<ArrowDownUp size={14} />}
          align="end"
          ariaLabel="Sort"
          value={filters.sort}
          onChange={setFilter('sort')}
          options={[
            { value: 'newest', label: 'Newest first' },
            { value: 'oldest', label: 'Oldest first' },
            { value: 'title', label: 'Title A–Z' },
          ]}
        />
      </div>

      <div className="scroll-area">
        {loading ? (
          <CenterSpinner />
        ) : visible.length === 0 ? (
          <EmptyState
            icon={<Film size={30} />}
            title={items.length ? 'No matches' : 'No videos yet'}
            action={
              !items.length && (
                <button className="btn btn-primary" onClick={() => setEditing('new')}>
                  <Plus size={16} /> Add the first video
                </button>
              )
            }
          >
            {items.length ? 'Try a different search or filter.' : 'Add links to videos or images from the shared Google Drive.'}
          </EmptyState>
        ) : (
          <motion.div className="media-grid" layout>
            <AnimatePresence initial={false}>
              {visible.map((it) => {
                const author = lookup(it.createdBy);
                const poster = it.postedBy ? lookup(it.postedBy) : author;
                return (
                  <motion.article
                    key={it.id}
                    layout
                    className="media-card"
                    initial={{ opacity: 0, scale: 0.97 }}
                    animate={{ opacity: 1, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.97 }}
                    transition={{ duration: 0.18 }}
                    onClick={() => navigate(`/projects/${project.id}/items/${it.id}`)}
                    tabIndex={0}
                    onKeyDown={(e) => e.key === 'Enter' && navigate(`/projects/${project.id}/items/${it.id}`)}
                  >
                    <div className="media-thumb">
                      <Thumbnail link={it.driveLink} kind={it.kind} projectId={project.id} itemId={it.id} />
                      <div className="thumb-shade" />
                      <div className="thumb-overlay">
                        <PlatformBadge platform={it.platform} />
                        {(it.version || 1) > 1 && (
                          <span className="thumb-pill" data-tip={`${it.version} versions`}>
                            <Layers size={12} /> v{it.version}
                          </span>
                        )}
                      </div>
                      <span className="thumb-kind">
                        {it.kind === 'image' ? <ImageIcon size={13} /> : <Play size={12} fill="currentColor" />}
                        {it.kind === 'image' ? 'Image' : 'Video'}
                      </span>
                      {it.kind !== 'image' && (
                        <span className="thumb-play" aria-hidden="true">
                          <Play size={20} fill="currentColor" />
                        </span>
                      )}
                      {canEdit(it) && (
                        <button
                          className="btn-icon thumb-edit"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditing(it);
                          }}
                          aria-label="Edit"
                          data-tip="Edit"
                        >
                          <Pencil size={15} />
                        </button>
                      )}
                    </div>
                    <div className="media-info">
                      <h3 className="media-title">{it.title}</h3>
                      <p className={`media-notes ${it.prompt ? '' : 'is-empty'}`}>{it.prompt || 'No notes'}</p>
                      <div className="media-foot">
                        <span className="media-by" data-tip={`${it.posted ? 'Posted' : 'Added'} by ${poster.displayName}`}>
                          <Avatar user={poster} size={20} />
                          <span className="media-by-name">{poster.displayName}</span>
                        </span>
                        <VoteCounts stats={versionStats(it, it.version || 1)} className="media-votes" />
                        {it.posted ? (
                          <span className="status-chip posted" data-tip={it.postedDate ? `Posted ${formatDate(it.postedDate)}` : 'Posted'}>
                            <CircleCheck size={13} /> {it.postedDate ? formatDate(it.postedDate) : 'Posted'}
                          </span>
                        ) : (
                          <span className="status-chip" data-tip={`Added ${formatRelative(it.createdAt)}`}>
                            <Clock size={13} /> Not posted
                          </span>
                        )}
                      </div>
                    </div>
                  </motion.article>
                );
              })}
            </AnimatePresence>
          </motion.div>
        )}
      </div>

      <ItemFormModal open={!!editing} onClose={() => setEditing(null)} project={project} item={editing === 'new' ? null : editing} />
    </div>
  );
}
