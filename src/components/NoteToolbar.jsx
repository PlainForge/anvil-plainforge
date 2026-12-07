import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useEditorState } from '@tiptap/react';
import {
  Bold,
  Check,
  ChevronDown,
  Code,
  Highlighter,
  Italic,
  Link,
  List,
  ListChecks,
  ListOrdered,
  Redo2,
  RemoveFormatting,
  SeparatorHorizontal,
  Strikethrough,
  TextAlignCenter,
  TextAlignEnd,
  TextAlignJustify,
  TextAlignStart,
  TextQuote,
  Underline,
  Undo2,
  Unlink,
} from 'lucide-react';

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

// Translucent so the text keeps its own color and stays readable on both themes.
export const NOTE_HIGHLIGHTS = [
  { value: 'rgba(250, 204, 21, 0.4)', label: 'Yellow' },
  { value: 'rgba(74, 222, 128, 0.35)', label: 'Green' },
  { value: 'rgba(56, 189, 248, 0.35)', label: 'Blue' },
  { value: 'rgba(192, 132, 252, 0.35)', label: 'Purple' },
  { value: 'rgba(244, 114, 182, 0.35)', label: 'Pink' },
  { value: 'rgba(251, 146, 60, 0.4)', label: 'Orange' },
  { value: 'rgba(248, 113, 113, 0.35)', label: 'Red' },
  { value: 'rgba(148, 163, 184, 0.35)', label: 'Gray' },
];

export const NOTE_ALIGNS = [
  { value: 'left', label: 'Align left', icon: TextAlignStart },
  { value: 'center', label: 'Align center', icon: TextAlignCenter },
  { value: 'right', label: 'Align right', icon: TextAlignEnd },
  { value: 'justify', label: 'Justify', icon: TextAlignJustify },
];

// Mac shows ⌘, everything else Ctrl, in the button tooltips.
const MOD = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent) ? '⌘' : 'Ctrl+';

// Keep the editor's selection when a toolbar control is pressed (mouse or touch), except on form fields inside a menu.
const keepFocus = (e) => {
  if (!e.target.closest?.('input')) e.preventDefault();
};

function ToolButton({ active, disabled, label, shortcut, onClick, children }) {
  return (
    <button
      type="button"
      className={`tool-btn ${active ? 'active' : ''}`}
      onPointerDown={keepFocus}
      onClick={onClick}
      disabled={disabled}
      aria-pressed={active}
      aria-label={label}
      data-tip={shortcut ? `${label} (${shortcut})` : label}
      aria-keyshortcuts={shortcut}
    >
      {children}
    </button>
  );
}

/** Small popover anchored to a toolbar button; rendered in a portal and kept inside the viewport. */
function ToolMenu({ label, button, children, className = '', active = false, onOpen }) {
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
        className={`tool-btn tool-menu-btn ${open ? 'open' : active ? 'active' : ''}`}
        onPointerDown={keepFocus}
        onClick={() => {
          setPos(null);
          if (!open) onOpen?.();
          setOpen((o) => !o);
        }}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={label}
        data-tip={label}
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

/** Grid of round color swatches with a "none" option first. */
function SwatchMenu({ title, current, colors, noneLabel, noneClass, onPick, close }) {
  const currentLabel = colors.find((x) => x.value === current)?.label || (current ? 'Custom' : noneLabel);
  return (
    <>
      <div className="color-menu-title">
        {title} · {currentLabel}
      </div>
      <div className="swatches">
        <button
          type="button"
          className={`swatch swatch-default ${noneClass} ${!current ? 'selected' : ''}`}
          onClick={() => {
            onPick(null);
            close();
          }}
          aria-label={noneLabel}
          data-tip={noneLabel}
        >
          A
        </button>
        {colors.map((c) => (
          <button
            key={c.value}
            type="button"
            className={`swatch ${current === c.value ? 'selected' : ''}`}
            style={{ '--sw': c.value }}
            onClick={() => {
              onPick(c.value);
              close();
            }}
            aria-label={c.label}
            data-tip={c.label}
          >
            {current === c.value && <Check size={14} strokeWidth={3} />}
          </button>
        ))}
      </div>
    </>
  );
}

function LinkForm({ initial, hasLink, onApply, onRemove, close }) {
  const [url, setUrl] = useState(initial);
  const submit = (e) => {
    e.preventDefault();
    onApply(url.trim());
    close();
  };
  return (
    <form className="link-form" onSubmit={submit}>
      <div className="color-menu-title">{hasLink ? 'Edit link' : 'Add link'}</div>
      <input
        className="input"
        type="url"
        inputMode="url"
        placeholder="https://…"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        autoFocus
        aria-label="Link address"
      />
      <div className="link-form-actions">
        {hasLink && (
          <button
            type="button"
            className="btn btn-ghost sm"
            onClick={() => {
              onRemove();
              close();
            }}
          >
            <Unlink size={14} /> Remove
          </button>
        )}
        <span className="grow" />
        <button type="submit" className="btn btn-primary sm" disabled={!url.trim()}>
          Apply
        </button>
      </div>
    </form>
  );
}

export default function NoteToolbar({ editor }) {
  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => ({
      bold: e.isActive('bold'),
      italic: e.isActive('italic'),
      underline: e.isActive('underline'),
      strike: e.isActive('strike'),
      code: e.isActive('code'),
      link: e.isActive('link'),
      href: e.getAttributes('link').href || '',
      size: e.getAttributes('textStyle').fontSize || null,
      color: e.getAttributes('textStyle').color || null,
      highlight: e.getAttributes('textStyle').backgroundColor || null,
      align: ['center', 'right', 'justify'].find((a) => e.isActive({ textAlign: a })) || 'left',
      bullet: e.isActive('bulletList'),
      ordered: e.isActive('orderedList'),
      task: e.isActive('taskList'),
      quote: e.isActive('blockquote'),
      canUndo: e.can().undo(),
      canRedo: e.can().redo(),
    }),
  });
  const chain = () => editor.chain().focus();
  const sizeLabel = NOTE_SIZES.find((x) => x.value === s.size)?.label || 'Custom';
  const AlignIcon = NOTE_ALIGNS.find((a) => a.value === s.align)?.icon || TextAlignStart;

  const applyLink = (raw) => {
    if (!raw) return;
    const href = /^[a-z][a-z0-9+.-]*:/i.test(raw) ? raw : `https://${raw}`;
    if (editor.state.selection.empty && !s.link) {
      // Nothing selected: insert the address itself as the link text.
      chain()
        .insertContent({ type: 'text', text: raw, marks: [{ type: 'link', attrs: { href } }] })
        .unsetMark('link')
        .run();
    } else {
      chain().extendMarkRange('link').setLink({ href }).run();
    }
  };

  return (
    <div className="note-toolbar" role="toolbar" aria-label="Formatting">
      <ToolButton label="Bold" shortcut={`${MOD}B`} active={s.bold} onClick={() => chain().toggleBold().run()}>
        <Bold size={17} strokeWidth={2.6} />
      </ToolButton>
      <ToolButton label="Italic" shortcut={`${MOD}I`} active={s.italic} onClick={() => chain().toggleItalic().run()}>
        <Italic size={17} />
      </ToolButton>
      <ToolButton label="Underline" shortcut={`${MOD}U`} active={s.underline} onClick={() => chain().toggleUnderline().run()}>
        <Underline size={17} />
      </ToolButton>
      <ToolButton label="Strikethrough" shortcut={`${MOD}Shift+S`} active={s.strike} onClick={() => chain().toggleStrike().run()}>
        <Strikethrough size={17} />
      </ToolButton>
      <ToolButton label="Inline code" shortcut={`${MOD}E`} active={s.code} onClick={() => chain().toggleCode().run()}>
        <Code size={17} />
      </ToolButton>

      <span className="tool-sep" />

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
          <SwatchMenu
            title="Text color"
            current={s.color}
            colors={NOTE_COLORS}
            noneLabel="Default"
            noneClass=""
            onPick={(c) => (c ? chain().setColor(c) : chain().unsetColor()).run()}
            close={close}
          />
        )}
      </ToolMenu>

      <ToolMenu
        label="Highlight"
        className="color-menu"
        active={!!s.highlight}
        button={
          <span className="tool-color" aria-hidden="true">
            <Highlighter size={16} />
            <span className="tool-color-bar" style={{ background: s.highlight || 'transparent' }} />
          </span>
        }
      >
        {(close) => (
          <SwatchMenu
            title="Highlight"
            current={s.highlight}
            colors={NOTE_HIGHLIGHTS}
            noneLabel="None"
            noneClass="swatch-none"
            onPick={(c) => (c ? chain().setBackgroundColor(c) : chain().unsetBackgroundColor()).run()}
            close={close}
          />
        )}
      </ToolMenu>

      <ToolMenu label="Link" active={s.link} className="link-menu" button={<Link size={17} />}>
        {(close) => (
          <LinkForm
            initial={s.href}
            hasLink={s.link}
            onApply={applyLink}
            onRemove={() => chain().extendMarkRange('link').unsetLink().run()}
            close={close}
          />
        )}
      </ToolMenu>

      <span className="tool-sep" />

      <ToolMenu label="Alignment" className="size-menu" button={<AlignIcon size={17} />}>
        {(close) =>
          NOTE_ALIGNS.map(({ value, label, icon: Icon }) => (
            <button
              key={value}
              type="button"
              role="menuitemradio"
              aria-checked={s.align === value}
              className={`tool-option ${s.align === value ? 'selected' : ''}`}
              onClick={() => {
                (value === 'left' ? chain().unsetTextAlign() : chain().setTextAlign(value)).run();
                close();
              }}
            >
              <span className="tool-option-label">
                <Icon size={16} /> {label}
              </span>
              {s.align === value && <Check size={15} />}
            </button>
          ))
        }
      </ToolMenu>
      <ToolButton label="Bulleted list" active={s.bullet} onClick={() => chain().toggleBulletList().run()}>
        <List size={18} />
      </ToolButton>
      <ToolButton label="Numbered list" active={s.ordered} onClick={() => chain().toggleOrderedList().run()}>
        <ListOrdered size={18} />
      </ToolButton>
      <ToolButton label="Checklist" active={s.task} onClick={() => chain().toggleTaskList().run()}>
        <ListChecks size={18} />
      </ToolButton>
      <ToolButton label="Quote" active={s.quote} onClick={() => chain().toggleBlockquote().run()}>
        <TextQuote size={18} />
      </ToolButton>
      <ToolButton label="Divider" onClick={() => chain().setHorizontalRule().run()}>
        <SeparatorHorizontal size={18} />
      </ToolButton>

      <span className="tool-sep" />
      <ToolButton label="Clear formatting" onClick={() => chain().unsetAllMarks().unsetTextAlign().run()}>
        <RemoveFormatting size={17} />
      </ToolButton>
      <ToolButton label="Undo" shortcut={`${MOD}Z`} disabled={!s.canUndo} onClick={() => chain().undo().run()}>
        <Undo2 size={17} />
      </ToolButton>
      <ToolButton label="Redo" shortcut={`${MOD}Shift+Z`} disabled={!s.canRedo} onClick={() => chain().redo().run()}>
        <Redo2 size={17} />
      </ToolButton>
    </div>
  );
}
