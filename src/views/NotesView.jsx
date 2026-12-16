import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NavLink, useNavigate, useParams } from 'react-router';
import { collection, deleteDoc, doc, orderBy, query, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { EditorContent, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { BackgroundColor, Color, FontSize, TextStyle } from '@tiptap/extension-text-style';
import TextAlign from '@tiptap/extension-text-align';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { ChevronLeft, FileX, NotebookPen, PanelLeftClose, PanelLeftOpen, Plus, Trash2 } from 'lucide-react';
import { db } from '../firebase';
import { useAuth } from '../context/AuthContext';
import { useData, useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { useDocSnapshot, useQuerySnapshot } from '../hooks/useFirestore';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useStoredToggle } from '../hooks/useStoredToggle';
import { formatRelative } from '../lib/time';
import ViewHeader from '../components/ViewHeader';
import EmptyState, { CenterSpinner } from '../components/EmptyState';
import SearchInput from '../components/SearchInput';
import Segmented from '../components/Segmented';
import Avatar from '../components/Avatar';
import { ConfirmModal } from '../components/Modal';
import NoteToolbar from '../components/NoteToolbar';
import NoteProjects, { NoteProjectTags } from '../components/NoteProjects';
import Select from '../components/Select';
import { projectIconOf } from '../lib/projectLook';
import { NoteMentionMenu, createNoteMention, mentionedUsers } from '../components/NoteMentions';
import TaskPopover from '../components/TaskPopover';

const MAX_HTML = 290000;
const SAVE_DELAY = 700;
// Empty notes are removed when their author leaves them. Delayed so a StrictMode remount can cancel it.
const pendingEmptyDeletes = new Map();

export default function NotesView() {
  const { noteId } = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const lookup = useUserLookup();
  const toast = useToast();
  const { projects, projectById } = useData();
  const { data: notes, loading } = useQuerySnapshot(() => query(collection(db, 'notes'), orderBy('updatedAt', 'desc')), []);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [projectFilter, setProjectFilter] = useState('all');
  // Like the sidebar, the notes list folds into a slim rail (wide screens only; phones show one screen at a time).
  const [collapsed, setCollapsed] = useStoredToggle('apf-notes-list-collapsed', false);
  const wide = useMediaQuery('(min-width: 769px)');
  const folded = collapsed && wide;

  // Only offer projects that some note links to.
  const linkedProjects = useMemo(() => {
    const ids = new Set(notes.flatMap((n) => n.projects || []));
    return projects.filter((p) => ids.has(p.id));
  }, [notes, projects]);

  const visible = useMemo(() => {
    const q = search.trim().toLowerCase();
    return notes.filter((n) => {
      if (filter === 'mine' && n.createdBy !== user.uid) return false;
      if (projectFilter !== 'all' && !n.projects?.includes(projectFilter)) return false;
      if (!q) return true;
      return [n.title, n.text, lookup(n.createdBy).displayName, ...(n.projects || []).map((id) => projectById[id]?.name)].some((s) => s?.toLowerCase().includes(q));
    });
  }, [notes, search, filter, projectFilter, user.uid, lookup, projectById]);

  const create = () => {
    const ref = doc(collection(db, 'notes'));
    setDoc(ref, { title: '', content: '', text: '', createdBy: user.uid, createdAt: serverTimestamp(), updatedAt: serverTimestamp() }).catch((err) => toast.error(err));
    navigate(`/notes/${ref.id}`, { state: { fresh: true } });
  };

  const newButton = (
    <button className="btn btn-primary" onClick={create}>
      <Plus size={16} /> <span className="hide-sm">New note</span>
    </button>
  );

  return (
    <div className={`view notes-view ${noteId ? 'has-note' : ''}`}>
      <ViewHeader icon={<span className="side-icon lg type-notes"><NotebookPen size={20} /></span>} title="Notes" subtitle="Ideas shared with everyone in the organization" actions={newButton} />
      <div className="notes-layout">
        {folded ? (
          <aside className="notes-list collapsed" aria-label="Notes">
            <button className="btn-icon notes-expand" onClick={() => setCollapsed(false)} aria-label="Show notes list" data-tip="Show notes list" data-tip-pos="right">
              <PanelLeftOpen size={17} />
            </button>
            <nav className="scroll-area notes-rail">
              {visible.map((n) => (
                <NavLink key={n.id} to={`/notes/${n.id}`} className="note-rail-item" aria-label={n.title || 'Untitled note'} data-tip={n.title || 'Untitled note'} data-tip-pos="right">
                  {(n.title || '?').trim().charAt(0).toUpperCase() || '?'}
                </NavLink>
              ))}
            </nav>
          </aside>
        ) : (
        <aside className="notes-list">
          <div className="notes-list-tools">
            <div className="notes-search-row">
              <SearchInput value={search} onChange={setSearch} placeholder="Search notes…" />
              {wide && (
                <button className="btn-icon sm" onClick={() => setCollapsed(true)} aria-label="Hide notes list" data-tip="Hide notes list">
                  <PanelLeftClose size={17} />
                </button>
              )}
            </div>
            <Segmented
              size="sm"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All notes' },
                { value: 'mine', label: 'Mine' },
              ]}
            />
            {(linkedProjects.length > 0 || projectFilter !== 'all') && (
              <Select
                variant="chip"
                label="Project"
                defaultValue="all"
                value={projectFilter}
                onChange={setProjectFilter}
                options={[
                  { value: 'all', label: 'Any project' },
                  { divider: true },
                  ...linkedProjects.map((p) => {
                    const Icon = projectIconOf(p);
                    return { value: p.id, label: p.name, icon: Icon && <Icon size={15} /> };
                  }),
                ]}
              />
            )}
          </div>
          <div className="scroll-area notes-items">
            {loading ? (
              <CenterSpinner />
            ) : visible.length === 0 ? (
              <EmptyState icon={<NotebookPen size={28} />} title={notes.length ? 'No matches' : 'No notes yet'} action={!notes.length && newButton}>
                {notes.length ? 'Try a different search or filter.' : 'Write down an idea. Everyone in the organization can read it.'}
              </EmptyState>
            ) : (
              visible.map((n) => {
                const by = lookup(n.createdBy);
                return (
                  <NavLink key={n.id} to={`/notes/${n.id}`} className="note-item">
                    <span className={`note-item-title ${n.title ? '' : 'untitled'}`}>{n.title || 'Untitled note'}</span>
                    <span className="note-item-excerpt">{n.text?.trim().slice(0, 160) || 'Empty note'}</span>
                    <NoteProjectTags ids={n.projects} />
                    <span className="note-item-meta">
                      <Avatar user={by} size={18} />
                      <span className="note-item-author">{n.createdBy === user.uid ? 'You' : by.displayName}</span>
                      <span className="dot-sep">·</span>
                      <span>{formatRelative(n.updatedAt)}</span>
                    </span>
                  </NavLink>
                );
              })
            )}
          </div>
        </aside>
        )}
        <section className="note-pane">
          {noteId ? (
            <NotePane key={noteId} noteId={noteId} />
          ) : (
            <EmptyState icon={<NotebookPen size={30} />} title="Pick a note" action={newButton}>
              Choose a note on the left, or start a new one.
            </EmptyState>
          )}
        </section>
      </div>
    </div>
  );
}

function NotePane({ noteId }) {
  const navigate = useNavigate();
  const { data: note, loading } = useDocSnapshot(() => doc(db, 'notes', noteId), [noteId]);
  // A just-created note may not exist locally for a moment.
  if (loading) return <CenterSpinner />;
  if (!note)
    return (
      <div className="note-missing">
        <button className="btn-icon back-btn mobile-only" onClick={() => navigate('/notes')} aria-label="Back to notes">
          <ChevronLeft size={20} />
        </button>
        <EmptyState icon={<FileX size={30} />} title="This note no longer exists">
          It may have been deleted by its author.
        </EmptyState>
      </div>
    );
  return <NoteEditor note={note} />;
}

function NoteEditor({ note }) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { isManager, canAccessProject, projectById, notifications, dismiss } = useData();
  const lookup = useUserLookup();
  const toast = useToast();
  const isOwner = note.createdBy === user.uid;
  // Tags: "@" for people and projects, "#" for tasks (see NoteMentions).
  const [mentionBridge] = useState(() => ({}));
  const [mentionExtension] = useState(() => createNoteMention(mentionBridge));
  const [openTask, setOpenTask] = useState(null); // { ref, anchor }
  const author = lookup(note.createdBy);
  const [title, setTitle] = useState(note.title || '');
  const [status, setStatus] = useState('saved'); // saved | pending | saving | error
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const titleRef = useRef(title);
  const latest = useRef({ html: note.content || '', text: note.text || '', mentions: note.mentions || [] });
  const dirty = useRef(false);
  const timer = useRef(null);
  const deleted = useRef(false);
  const titleInput = useRef(null);

  const save = useCallback(async () => {
    clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current || deleted.current) return;
    if (latest.current.html.length > MAX_HTML) {
      setStatus('error');
      toast.error('This note is too long to save. Split it into another note.');
      return;
    }
    dirty.current = false;
    setStatus('saving');
    try {
      await updateDoc(doc(db, 'notes', note.id), {
        title: titleRef.current.trim().slice(0, 200),
        content: latest.current.html,
        text: latest.current.text.slice(0, 20000),
        mentions: latest.current.mentions,
        updatedAt: serverTimestamp(),
      });
      if (!dirty.current) setStatus('saved');
    } catch (err) {
      dirty.current = true;
      setStatus('error');
      toast.error(err);
    }
  }, [note.id, toast]);

  const schedule = useCallback(() => {
    dirty.current = true;
    setStatus('pending');
    clearTimeout(timer.current);
    timer.current = setTimeout(save, SAVE_DELAY);
  }, [save]);

  const editor = useEditor({
    extensions: [
      // No headings or code blocks (size covers headings) and no font changes.
      StarterKit.configure({
        heading: false,
        codeBlock: false,
        // Authors click links to edit them; readers click to open them.
        link: { openOnClick: !isOwner, autolink: true, defaultProtocol: 'https' },
      }),
      TextStyle,
      Color,
      BackgroundColor,
      FontSize,
      TextAlign.configure({ types: ['paragraph'] }),
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({ placeholder: isOwner ? 'Start writing your idea… Type @ or # to tag' : '' }),
      mentionExtension,
    ],
    content: note.content || '',
    editable: isOwner,
    editorProps: { attributes: { class: 'note-content', 'aria-label': 'Note' } },
    onUpdate: ({ editor: e }) => {
      latest.current = { html: e.isEmpty ? '' : e.getHTML(), text: e.getText({ blockSeparator: '\n' }), mentions: mentionedUsers(e.state.doc) };
      schedule();
    },
  });

  // Readers follow the author's edits live.
  useEffect(() => {
    if (isOwner || !editor || editor.isDestroyed) return;
    const html = note.content || '';
    if ((editor.isEmpty ? '' : editor.getHTML()) !== html) editor.commands.setContent(html, { emitUpdate: false });
  }, [editor, isOwner, note.content]);

  // Save when leaving the note or the app (iOS home-screen apps get `pagehide`, not `beforeunload`).
  useEffect(() => {
    if (!isOwner) return undefined;
    clearTimeout(pendingEmptyDeletes.get(note.id));
    const flush = () => save();
    const onVisibility = () => document.visibilityState === 'hidden' && save();
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
      save();
      if (!deleted.current && !titleRef.current.trim() && !latest.current.text.trim()) {
        pendingEmptyDeletes.set(
          note.id,
          setTimeout(() => {
            pendingEmptyDeletes.delete(note.id);
            deleteDoc(doc(db, 'notes', note.id)).catch(() => {});
          }, 400),
        );
      }
    };
  }, [isOwner, note.id, save]);

  // New notes start in the title.
  useEffect(() => {
    if (isOwner && !note.title && !note.content) titleInput.current?.focus();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // When the on-screen keyboard opens, keep the caret in view.
  useEffect(() => {
    const vv = window.visualViewport;
    if (!vv || !editor || !isOwner) return undefined;
    const onResize = () => editor.isFocused && editor.commands.scrollIntoView();
    vv.addEventListener('resize', onResize);
    return () => vv.removeEventListener('resize', onResize);
  }, [editor, isOwner]);

  // Notifications about being tagged in this note are seen once it's open.
  useEffect(() => {
    if (document.visibilityState !== 'visible') return;
    notifications.filter((n) => n.link === `/notes/${note.id}`).forEach((n) => dismiss(n));
  }, [notifications, note.id, dismiss]);

  // Readers click a tag to open it; the author, who clicks to edit, uses Ctrl/⌘-click (as for links).
  const openTag = (e) => {
    const el = e.target instanceof Element ? e.target.closest('.note-content [data-card]') : null;
    if (!el || (isOwner && !(e.metaKey || e.ctrlKey))) return;
    const value = el.getAttribute('data-card');
    const kind = value.slice(0, value.indexOf(':'));
    const id = value.slice(value.indexOf(':') + 1);
    if (!id) return;
    e.preventDefault();
    if (kind === 'user') navigate(`/users/${id}`);
    else if (kind === 'project' && canAccessProject(projectById[id])) navigate(`/projects/${id}`);
    else if (kind === 'task' && /^[\w-]+\/[\w-]+$/.test(id)) setOpenTask({ ref: id, anchor: el });
  };

  const setProjects = async (projects) => {
    try {
      await updateDoc(doc(db, 'notes', note.id), { projects, updatedAt: serverTimestamp() });
    } catch (err) {
      toast.error(err);
    }
  };

  const remove = async () => {
    setDeleting(true);
    try {
      deleted.current = true;
      clearTimeout(timer.current);
      await deleteDoc(doc(db, 'notes', note.id));
      toast.success('Note deleted');
      navigate('/notes', { replace: true });
    } catch (err) {
      deleted.current = false;
      toast.error(err);
      setDeleting(false);
    }
  };

  const statusText = { saved: 'Saved', pending: 'Editing…', saving: 'Saving…', error: 'Not saved' }[status];

  return (
    <div className="note-editor">
      <div className="note-head">
        <button className="btn-icon back-btn mobile-only" onClick={() => navigate('/notes')} aria-label="Back to notes" data-tip="Back to notes">
          <ChevronLeft size={20} />
        </button>
        <div className="note-byline">
          <Avatar user={author} size={28} />
          <div className="note-byline-text">
            <strong>{isOwner ? 'Your note' : author.displayName}</strong>
            <span>
              {isOwner ? 'Everyone can read it' : 'Read only'} · Edited {formatRelative(note.updatedAt)}
            </span>
          </div>
        </div>
        {isOwner && <span className={`save-state ${status}`}>{statusText}</span>}
        {(isOwner || isManager) && (
          <button className="btn-icon" onClick={() => setConfirmDelete(true)} aria-label="Delete note" data-tip="Delete note">
            <Trash2 size={17} />
          </button>
        )}
      </div>
      {isOwner && editor && <NoteToolbar editor={editor} />}
      <div className="scroll-area note-scroll">
        {/* Tags of the person reading stand out. */}
        {/^[\w-]+$/.test(user.uid) && <style>{`.note-content [data-card="user:${user.uid}"]{background:var(--accent-soft);color:var(--accent)}`}</style>}
        <article className={`note-doc ${isOwner ? '' : 'reading'}`} onClick={openTag}>
          {isOwner ? (
            <textarea
              ref={titleInput}
              className="note-title-input"
              rows={1}
              value={title}
              maxLength={200}
              placeholder="Untitled note"
              aria-label="Title"
              onChange={(e) => {
                const v = e.target.value.replace(/\n/g, ' ');
                setTitle(v);
                titleRef.current = v;
                schedule();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  if (!editor) return;
                  // Move focus synchronously so fast typing doesn't land in the title.
                  editor.commands.setTextSelection(1);
                  editor.view.focus();
                }
              }}
            />
          ) : (
            <h1 className={`note-title ${note.title ? '' : 'untitled'}`}>{note.title || 'Untitled note'}</h1>
          )}
          <NoteProjects ids={note.projects} editable={isOwner} onChange={setProjects} />
          <EditorContent editor={editor} />
        </article>
      </div>
      {isOwner && <NoteMentionMenu bridge={mentionBridge} meId={user.uid} />}
      {openTask && <TaskPopover key={openTask.ref} taskRef={openTask.ref} anchor={openTask.anchor} onClose={() => setOpenTask(null)} />}
      <ConfirmModal open={confirmDelete} onClose={() => setConfirmDelete(false)} onConfirm={remove} busy={deleting} danger title="Delete this note?" confirmLabel="Delete note">
        “{note.title || 'Untitled note'}” will be removed for everyone.
      </ConfirmModal>
    </div>
  );
}
