import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router';
import { Check, FolderPlus, X } from 'lucide-react';
import { useData } from '../context/DataContext';
import { PROJECT_TYPES } from '../lib/constants';

export const MAX_NOTE_PROJECTS = 30;

function ProjectIcon({ project, size = 13 }) {
  const Icon = PROJECT_TYPES[project.type]?.icon;
  return <span className={`side-icon note-project-icon type-${project.type}`}>{Icon && <Icon size={size} />}</span>;
}

/** Small project chip used in the notes list (not a link, since the list row is already one). */
export function NoteProjectTags({ ids }) {
  const { projectById } = useData();
  const projects = (ids || []).map((id) => projectById[id]).filter(Boolean);
  if (!projects.length) return null;
  return (
    <span className="note-item-projects">
      {projects.slice(0, 3).map((p) => (
        <span key={p.id} className="note-project-tag">
          <ProjectIcon project={p} size={11} />
          {p.name}
        </span>
      ))}
      {projects.length > 3 && <span className="note-project-tag more">+{projects.length - 3}</span>}
    </span>
  );
}

/** Popover listing the projects the author can link, with a check on the linked ones. */
function ProjectPicker({ anchor, selected, onToggle, onClose }) {
  const { myProjects } = useData();
  const [search, setSearch] = useState('');
  const [pos, setPos] = useState(null);
  const menu = useRef(null);

  useLayoutEffect(() => {
    const a = anchor.current?.getBoundingClientRect();
    const m = menu.current?.getBoundingClientRect();
    if (!a || !m) return;
    const left = Math.max(8, Math.min(a.left, window.innerWidth - m.width - 8));
    setPos({ left, top: a.bottom + 6 });
  }, [anchor]);

  useEffect(() => {
    const onDown = (e) => !menu.current?.contains(e.target) && !anchor.current?.contains(e.target) && onClose();
    const onKey = (e) => e.key === 'Escape' && onClose();
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', onClose);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', onClose);
    };
  }, [anchor, onClose]);

  const q = search.trim().toLowerCase();
  const shown = myProjects.filter((p) => !q || p.name.toLowerCase().includes(q));
  const full = selected.length >= MAX_NOTE_PROJECTS;

  return createPortal(
    <div ref={menu} className="tool-menu project-picker" role="menu" style={pos || { visibility: 'hidden' }}>
      <div className="color-menu-title">Link projects</div>
      {myProjects.length > 6 && <input className="input project-picker-search" placeholder="Find a project…" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus aria-label="Find a project" />}
      <div className="project-picker-list">
        {shown.length === 0 && <p className="project-picker-empty">{myProjects.length ? 'No matches' : 'You are not in any projects yet.'}</p>}
        {shown.map((p) => {
          const on = selected.includes(p.id);
          return (
            <button key={p.id} type="button" role="menuitemcheckbox" aria-checked={on} className={`tool-option ${on ? 'selected' : ''}`} disabled={!on && full} onClick={() => onToggle(p.id)}>
              <span className="tool-option-label">
                <ProjectIcon project={p} size={14} />
                {p.name}
              </span>
              {on && <Check size={15} />}
            </button>
          );
        })}
      </div>
    </div>,
    document.body,
  );
}

/**
 * Linked projects shown under a note's title. Everyone sees the chips (which open the project);
 * the author can add and remove them.
 */
export default function NoteProjects({ ids, editable, onChange }) {
  const { projectById, canAccessProject } = useData();
  const [open, setOpen] = useState(false);
  const button = useRef(null);
  const selected = useMemo(() => (ids || []).filter((id) => projectById[id]), [ids, projectById]);

  if (!editable && selected.length === 0) return null;

  const toggle = (id) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <div className="note-projects" aria-label="Linked projects">
      {selected.map((id) => {
        const p = projectById[id];
        const body = (
          <>
            <ProjectIcon project={p} />
            <span className="note-project-name">{p.name}</span>
          </>
        );
        return (
          <span key={id} className="note-project-chip">
            {canAccessProject(p) ? (
              <Link to={`/projects/${id}`} className="note-project-link" data-tip={`Open ${p.name}`}>
                {body}
              </Link>
            ) : (
              <span className="note-project-link" data-tip="You are not in this project">
                {body}
              </span>
            )}
            {editable && (
              <button type="button" className="note-project-remove" onClick={() => toggle(id)} aria-label={`Unlink ${p.name}`} data-tip="Unlink">
                <X size={13} />
              </button>
            )}
          </span>
        );
      })}
      {editable && (
        <button ref={button} type="button" className={`note-project-add ${open ? 'open' : ''}`} onClick={() => setOpen((o) => !o)} aria-haspopup="menu" aria-expanded={open}>
          <FolderPlus size={14} /> {selected.length ? 'Link' : 'Link a project'}
        </button>
      )}
      {open && <ProjectPicker anchor={button} selected={selected} onToggle={toggle} onClose={() => setOpen(false)} />}
    </div>
  );
}
