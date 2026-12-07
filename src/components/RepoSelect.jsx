import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { Archive, Check, ChevronDown, Lock, RefreshCw, X } from 'lucide-react';
import { callables } from '../firebase';
import { errorMessage } from '../lib/errors';
import { formatRelative } from '../lib/time';
import { GitHubIcon } from './Icons';
import { Spinner } from './EmptyState';

// Shared for the session so reopening a form doesn't refetch.
let cached = null;
let inflight = null;

function loadRepos(refresh = false) {
  if (cached && !refresh) return Promise.resolve(cached);
  if (inflight && !refresh) return inflight;
  inflight = callables
    .listOrgRepos({ refresh })
    .then((res) => {
      cached = res.data.repos;
      return cached;
    })
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

const repoNameFromUrl = (url) => url?.match(/github\.com\/([^/]+\/[^/?#]+)/)?.[1]?.replace(/\.git$/, '') || url;

/**
 * Optional organization repository picker.
 * value: { url, fullName } | null — onChange receives the same shape, or null for "no repository".
 * Falls back to a plain URL field when the repository list isn't available.
 */
export default function RepoSelect({ value, onChange }) {
  const [open, setOpen] = useState(false);
  const [repos, setRepos] = useState(cached);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [manual, setManual] = useState(false);
  const [query, setQuery] = useState('');
  const searchRef = useRef(null);

  const fetchRepos = async (refresh = false) => {
    setLoading(true);
    setError(null);
    try {
      setRepos(await loadRepos(refresh));
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (open && !repos && !loading && !error) fetchRepos();
    if (open) setTimeout(() => searchRef.current?.focus(), 60);
    if (!open) setQuery('');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!repos) return [];
    return q ? repos.filter((r) => r.name.toLowerCase().includes(q) || r.description.toLowerCase().includes(q)) : repos;
  }, [repos, query]);

  const choose = (repo) => {
    onChange(repo ? { url: repo.url, fullName: repo.fullName } : null);
    setOpen(false);
  };

  if (manual) {
    return (
      <div className="repo-manual">
        <input
          className="input"
          type="url"
          value={value?.url || ''}
          onChange={(e) => onChange(e.target.value.trim() ? { url: e.target.value, fullName: repoNameFromUrl(e.target.value) } : null)}
          placeholder="https://github.com/…"
          autoFocus
        />
        <button type="button" className="btn btn-ghost sm" onClick={() => setManual(false)}>
          Choose from list
        </button>
      </div>
    );
  }

  const label = value?.url ? value.fullName || repoNameFromUrl(value.url) : null;

  return (
    <div className={`repo-select ${open ? 'open' : ''}`}>
      <button type="button" className="repo-trigger" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
        <GitHubIcon size={16} />
        <span className={`grow repo-trigger-label ${label ? '' : 'muted'}`}>{label || 'No repository'}</span>
        {label && (
          <span
            role="button"
            tabIndex={0}
            className="btn-icon sm"
            aria-label="Clear repository"
            onClick={(e) => {
              e.stopPropagation();
              onChange(null);
            }}
            onKeyDown={(e) => e.key === 'Enter' && (e.stopPropagation(), onChange(null))}
          >
            <X size={14} />
          </span>
        )}
        <ChevronDown size={16} className="repo-chevron" />
      </button>

      <AnimatePresence initial={false}>
        {open && (
          <motion.div className="repo-panel" initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.2 }}>
            <div className="repo-panel-inner">
              <div className="repo-search">
                <input
                  ref={searchRef}
                  className="input"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search repositories…"
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') setOpen(false);
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      if (filtered[0]) choose(filtered[0]);
                    }
                  }}
                />
                <button type="button" className="btn-icon" onClick={() => fetchRepos(true)} disabled={loading} data-tip="Refresh list" aria-label="Refresh list">
                  <RefreshCw size={15} className={loading ? 'spin' : ''} />
                </button>
              </div>

              <div className="repo-list">
                {loading && !repos ? (
                  <div className="repo-status">
                    <Spinner size={18} /> Loading repositories…
                  </div>
                ) : error ? (
                  <div className="repo-status column">
                    <span>{error}</span>
                    <span className="row-actions">
                      <button type="button" className="btn btn-soft sm" onClick={() => fetchRepos(true)}>
                        Try again
                      </button>
                      <button type="button" className="btn btn-ghost sm" onClick={() => setManual(true)}>
                        Enter URL instead
                      </button>
                    </span>
                  </div>
                ) : (
                  <>
                    <button type="button" className={`repo-option ${!value?.url ? 'selected' : ''}`} onClick={() => choose(null)}>
                      <span className="grow muted">No repository</span>
                      {!value?.url && <Check size={15} />}
                    </button>
                    {filtered.map((r) => {
                      const selected = value?.url === r.url;
                      return (
                        <button type="button" key={r.id} className={`repo-option ${selected ? 'selected' : ''}`} onClick={() => choose(r)}>
                          <span className="grow repo-option-text">
                            <span className="repo-name">
                              {r.name}
                              {r.private && <Lock size={12} className="muted" aria-label="Private" />}
                              {r.archived && <Archive size={12} className="muted" aria-label="Archived" />}
                            </span>
                            {(r.description || r.pushedAt) && (
                              <span className="repo-desc">{r.description || `Updated ${formatRelative(r.pushedAt)}`}</span>
                            )}
                          </span>
                          {selected && <Check size={15} />}
                        </button>
                      );
                    })}
                    {repos && filtered.length === 0 && <div className="repo-status">No repositories match “{query}”.</div>}
                  </>
                )}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
