import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { arrayRemove, arrayUnion, collection, doc, orderBy, query, serverTimestamp, updateDoc, where } from 'firebase/firestore';
import { Check, CircleCheck, Film, Image as ImageIcon, Link2, ListTodo, X } from 'lucide-react';
import { db } from '../firebase';
import { useToast } from '../context/ToastContext';
import { useQuerySnapshot } from '../hooks/useFirestore';
import { TASK_STATUSES } from '../lib/constants';
import Modal from '../components/Modal';
import SearchInput from '../components/SearchInput';
import { ColorDot } from '../components/Select';
import { Thumbnail } from './ContentLibrary';

export const MAX_TASK_ITEMS = 50;

function KindLabel({ item }) {
  const image = item.kind === 'image';
  return (
    <span className="linked-kind">
      {image ? <ImageIcon size={12} /> : <Film size={12} />} {image ? 'Image' : 'Video'}
      {item.posted && (
        <>
          <span className="dot-sep">·</span>
          <CircleCheck size={12} className="text-success" /> Posted
        </>
      )}
    </span>
  );
}

/** Picker listing the project's library; toggles items on the task immediately. */
function VideoPicker({ open, onClose, projectId, items, linked, onToggle }) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const shown = items.filter((i) => !q || i.title?.toLowerCase().includes(q));
  const full = linked.length >= MAX_TASK_ITEMS;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Link videos"
      footer={
        <button className="btn btn-primary" onClick={onClose}>
          Done
        </button>
      }
    >
      <div className="video-picker">
        <SearchInput value={search} onChange={setSearch} placeholder="Search the library…" />
        {items.length === 0 ? (
          <p className="muted small">This project's library is empty. Add videos in the Library tab first.</p>
        ) : shown.length === 0 ? (
          <p className="muted small">No matches.</p>
        ) : (
          <div className="video-picker-list">
            {shown.map((i) => {
              const on = linked.includes(i.id);
              return (
                <button key={i.id} type="button" className={`linked-row pick ${on ? 'selected' : ''}`} onClick={() => onToggle(i.id, !on)} disabled={!on && full} aria-pressed={on}>
                  <span className="version-thumb">
                    <Thumbnail link={i.driveLink} kind={i.kind} projectId={projectId} itemId={i.id} />
                  </span>
                  <span className="linked-text">
                    <span className="linked-title">{i.title}</span>
                    <KindLabel item={i} />
                  </span>
                  <span className={`pick-check ${on ? 'on' : ''}`}>{on && <Check size={14} strokeWidth={3} />}</span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** "Linked videos" card on a task in a content project. Anyone in the project can link or unlink. */
export default function TaskVideos({ projectId, task }) {
  const toast = useToast();
  const [picking, setPicking] = useState(false);
  const { data: items } = useQuerySnapshot(() => query(collection(db, 'projects', projectId, 'items'), orderBy('createdAt', 'desc')), [projectId]);
  const linkedIds = useMemo(() => task.items || [], [task.items]);
  const byId = useMemo(() => Object.fromEntries(items.map((i) => [i.id, i])), [items]);
  // Items deleted from the library simply drop out of the list.
  const linked = linkedIds.map((id) => byId[id]).filter(Boolean);

  const toggle = async (itemId, add) => {
    try {
      await updateDoc(doc(db, 'projects', projectId, 'tasks', task.id), {
        items: add ? arrayUnion(itemId) : arrayRemove(itemId),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      toast.error(err);
    }
  };

  return (
    <section className="detail-card linked-card">
      <div className="card-head">
        <h3>
          Linked videos <span className="count-pill">{linked.length}</span>
        </h3>
        <button className="btn btn-soft sm" onClick={() => setPicking(true)}>
          <Link2 size={14} /> Link video
        </button>
      </div>
      {linked.length === 0 ? (
        <p className="muted small">No videos linked yet. Link the library items this task is about.</p>
      ) : (
        <div className="linked-list">
          {linked.map((i) => (
            <div key={i.id} className="linked-row">
              <Link to={`/projects/${projectId}/items/${i.id}`} className="linked-main">
                <span className="version-thumb">
                  <Thumbnail link={i.driveLink} kind={i.kind} projectId={projectId} itemId={i.id} />
                </span>
                <span className="linked-text">
                  <span className="linked-title">{i.title}</span>
                  <KindLabel item={i} />
                </span>
              </Link>
              <button className="btn-icon sm linked-remove" onClick={() => toggle(i.id, false)} aria-label={`Unlink ${i.title}`} data-tip="Unlink">
                <X size={15} />
              </button>
            </div>
          ))}
        </div>
      )}
      <VideoPicker open={picking} onClose={() => setPicking(false)} projectId={projectId} items={items} linked={linkedIds} onToggle={toggle} />
    </section>
  );
}

/** "Tasks" card on a library item: the tasks that link to it. */
export function ItemTasks({ projectId, itemId }) {
  const { data: tasks } = useQuerySnapshot(() => query(collection(db, 'projects', projectId, 'tasks'), where('items', 'array-contains', itemId)), [projectId, itemId]);
  if (!tasks.length) return null;
  return (
    <section className="detail-card linked-card">
      <div className="card-head">
        <h3>
          Tasks <span className="count-pill">{tasks.length}</span>
        </h3>
      </div>
      <div className="linked-list">
        {tasks.map((t) => {
          const s = TASK_STATUSES[t.status || 'todo'];
          return (
            <Link key={t.id} to={`/projects/${projectId}/tasks/${t.id}`} className="linked-row linked-main task-link">
              <ListTodo size={17} className="muted" />
              <span className="linked-text">
                <span className="linked-title">{t.title}</span>
              </span>
              <span className="linked-kind">
                <ColorDot color={s.color} /> {s.label}
              </span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}
