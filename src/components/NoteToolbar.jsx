import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditorState } from '@tiptap/react';
import { Bold, Check, ChevronDown, List, ListChecks, ListOrdered, Redo2, Undo2 } from 'lucide-react';

export const NOTE_SIZES = [
  { value: '14px', label: 'Small' },
  { value: null, label: 'Normal' },
  { value: '20px', label: 'Large' },
  { value: '28px', label: 'Huge' },
];

// Mid-tone colors that stay readable on both the light and dark themes.
export const NOTE_COLORS = [
  { value: '#94a3b8', label: 'Gray' },
  { value: '#ef4444', label: 'Red' },
  { value: '#f97316', label: 'Orange' },
  { value: '#d97706', label: 'Amber' },
  { value: '#16a34a', label: 'Green' },
  { value: '#0d9488', label: 'Teal' },
  { value: '#3b82f6', label: 'Blue' },
  { value: '#8b5cf6', label: 'Purple' },
  { value: '#db2777', label: 'Pink' },
];

// Keep the editor's selection when a toolbar control is pressed (mouse or touch).
const keepFocus = (e) => e.preventDefault();

function ToolButton({ active, disabled, label, onClick, children }) {
  return (
    <button type="button" className={`tool-btn ${active ? 'active' : ''}`} onPointerDown={keepFocus} onClick={onClick} disabled={disabled} aria-pressed={active} aria-label={label} title={label}>
      {children}
    </button>
  );
}

/** Small popover anchored to a toolbar button; rendered in a portal and kept inside the viewport. */
function ToolMenu({ label, button, children, className = '' }) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState(null);
  const anchor = useRef(null);
  const menu = useRef(null);

  useLayoutEffect(() => {
    if (!open || !anchor.current || !menu.current) return;
    const a = anchor.current.getBoundingClientRect();
    const m = menu.current.getBoundingClientRect();
    const vw = window.innerWidth;
    const left = Math.max(8, Math.min(a.left, vw - m.width - 8));
    setPos({ left, top: a.bottom + 6 });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onDown = (e) => !menu.current?.contains(e.target) && !anchor.current?.contains(e.target) && setOpen(false);
    const onKey = (e) => e.key === 'Escape' && setOpen(false);
    const close = () => setOpen(false);
    document.addEventListener('pointerdown', onDown);
    window.addEventListener('keydown', onKey);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', onDown);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('resize', close);
    };
  }, [open]);

  return (
    <>
      <button
        ref={anchor}
        type="button"
        className={`tool-btn tool-menu-btn ${open ? 'open' : ''}`}
        onPointerDown={keepFocus}
        onClick={() => {
          setPos(null);
          setOpen((o) => !o);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        title={label}
      >
        {button}
        <ChevronDown size={13} className="tool-caret" />
      </button>
      {open &&
        createPortal(
          <div ref={menu} className={`tool-menu ${className}`} role="menu" style={pos ? { left: pos.left, top: pos.top } : { visibility: 'hidden' }} onPointerDown={keepFocus}>
            {children(() => setOpen(false))}
          </div>,
          document.body,
        )}
    </>
  );
}

export default function NoteToolbar({ editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      size: e.getAttributes('textStyle').fontSize || null,
      color: e.getAttributes('textStyle').color || null,
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();
  const sizeLabel = NOTE_SIZES.find((x) => x.value === s.size)?.label || 'Custom';
  const colorLabel = NOTE_COLORS.find((x) => x.value === s.color)?.label || (s.color ? 'Custom' : 'Default');

  return (
    <div className="note-toolbar" role="toolbar" aria-label="Formatting">
      <ToolButton label="Bold" active={s.bold} onClick={() => chain().toggleBold().run()}>
        <Bold size={17} strokeWidth={2.6} />
      </ToolButton>

      <ToolMenu label="Text size" className="size-menu" button={<span className="tool-text">{sizeLabel}</span>}>
        {(close) =>
          NOTE_SIZES.map((opt) => (
            <button
              key={opt.label}
              type="button"
              role="menuitemradio"
              aria-checked={s.size === opt.value}
              className={`tool-option ${s.size === opt.value ? 'selected' : ''}`}
              onClick={() => {
                (opt.value ? chain().setFontSize(opt.value) : chain().unsetFontSize()).run();
                close();
              }}
            >
              <span style={{ fontSize: opt.value || '16px', fontWeight: 600 }}>{opt.label}</span>
              {s.size === opt.value && <Check size={15} />}
            </button>
          ))
        }
      </ToolMenu>

      <ToolMenu
        label="Text color"
        className="color-menu"
        button={
          <span className="tool-color" aria-hidden="true">
            A<span className="tool-color-bar" style={{ background: s.color || 'var(--text)' }} />
          </span>
        }
      >
        {(close) => (
          <>
            <div className="color-menu-title">Text color · {colorLabel}</div>
            <div className="swatches">
              <button
                type="button"
                className={`swatch swatch-default ${!s.color ? 'selected' : ''}`}
                onClick={() => {
                  chain().unsetColor().run();
                  close();
                }}
                aria-label="Default color"
                title="Default"
              >
                A
              </button>
              {NOTE_COLORS.map((c) => (
                <button
                  key={c.value}
                  type="button"
                  className={`swatch ${s.color === c.value ? 'selected' : ''}`}
                  style={{ '--sw': c.value }}
                  onClick={() => {
                    chain().setColor(c.value).run();
                    close();
                  }}
                  aria-label={c.label}
                  title={c.label}
                >
                  {s.color === c.value && <Check size={14} strokeWidth={3} />}
                </button>
              ))}
            </div>
          </>
        )}
      </ToolMenu>

      <span className="tool-sep" />
      <ToolButton label="Bulleted list" active={s.bullet} onClick={() => chain().toggleBulletList().run()}>
        <List size={18} />
      </ToolButton>
      <ToolButton label="Numbered list" active={s.ordered} onClick={() => chain().toggleOrderedList().run()}>
        <ListOrdered size={18} />
      </ToolButton>
      <ToolButton label="Checklist" active={s.task} onClick={() => chain().toggleTaskList().run()}>
        <ListChecks size={18} />
      </ToolButton>
      <span className="tool-sep" />
      <ToolButton label="Undo" disabled={!s.canUndo} onClick={() => chain().undo().run()}>
        <Undo2 size={17} />
      </ToolButton>
      <ToolButton label="Redo" disabled={!s.canRedo} onClick={() => chain().redo().run()}>
        <Redo2 size={17} />
      </ToolButton>
    </div>
  );
}
