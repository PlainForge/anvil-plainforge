import { useEffect, useState } from 'react';
import { PanelRightClose, X } from 'lucide-react';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { useStoredToggle } from '../hooks/useStoredToggle';

/**
 * Right-hand panel (group chat, discussions).
 * Wide screens: docked next to the content; collapses to a slim rail (state remembered per `storageKey`).
 * Narrow screens: a drawer that slides in over the content, opened with a floating button.
 * Children stay mounted while hidden so live listeners and drafts are kept.
 */
export default function SidePanel({ title, icon: Icon, storageKey, openInitially = false, children }) {
  const docked = useMediaQuery('(min-width: 901px)');
  const [collapsed, setCollapsed] = useStoredToggle(`apf-panel-${storageKey}`, false);
  const [drawerOpen, setDrawerOpen] = useState(openInitially);

  useEffect(() => {
    if (openInitially) {
      setCollapsed(false);
      setDrawerOpen(true);
    }
  }, [openInitially, setCollapsed]);

  useEffect(() => {
    if (docked || !drawerOpen) return undefined;
    const onKey = (e) => e.key === 'Escape' && setDrawerOpen(false);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [docked, drawerOpen]);

  const open = docked ? !collapsed : drawerOpen;
  const close = () => (docked ? setCollapsed(true) : setDrawerOpen(false));

  return (
    <>
      {!docked && (
        <>
          <button className={`panel-fab ${drawerOpen ? 'hidden' : ''}`} onClick={() => setDrawerOpen(true)} aria-label={`Open ${title}`} title={title}>
            <Icon size={22} />
          </button>
          <div className={`panel-backdrop ${drawerOpen ? 'show' : ''}`} onClick={() => setDrawerOpen(false)} />
        </>
      )}
      <aside className={`side-panel ${docked ? 'docked' : 'drawer'} ${open ? 'open' : 'closed'}`} aria-label={title} aria-hidden={!open && !docked ? true : undefined}>
        {docked && (
          <button className="panel-rail" onClick={() => setCollapsed(false)} aria-label={`Show ${title}`} title={`Show ${title}`} tabIndex={open ? -1 : 0}>
            <Icon size={18} />
            <span className="panel-rail-label">{title}</span>
          </button>
        )}
        <div className="panel-inner" inert={!open ? true : undefined}>
          <div className="panel-head">
            <Icon size={16} className="panel-head-icon" />
            <span className="panel-title">{title}</span>
            <button className="btn-icon sm" onClick={close} aria-label={`Hide ${title}`} title={`Hide ${title}`}>
              {docked ? <PanelRightClose size={17} /> : <X size={18} />}
            </button>
          </div>
          {children}
        </div>
      </aside>
    </>
  );
}
