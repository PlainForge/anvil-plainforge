import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Copy, ExternalLink, FileCode2, GitBranch, GitCommitHorizontal, GitMerge, RefreshCw, ShieldCheck } from 'lucide-react';
import { callables } from '../firebase';
import { useUserLookup } from '../context/DataContext';
import { errorMessage } from '../lib/errors';
import { formatDayLabel, formatRelative, toDate } from '../lib/time';
import Avatar from '../components/Avatar';
import EmptyState, { CenterSpinner, Spinner } from '../components/EmptyState';
import SearchInput from '../components/SearchInput';
import Select from '../components/Select';
import { GitHubIcon } from '../components/Icons';

const FILE_STATUS = { added: 'A', removed: 'D', modified: 'M', renamed: 'R', copied: 'C', changed: 'M' };
const dayKey = (iso) => {
  const d = toDate(iso);
  return d ? `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}` : '';
};
const fullDate = (iso) => toDate(iso)?.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) || '';

/** Lines added/removed, with a five-block bar like GitHub's. */
function DiffStat({ additions, deletions }) {
  const total = additions + deletions;
  const green = total ? Math.round((additions / total) * 5) : 0;
  return (
    <span className="diffstat">
      <span className="add">+{additions}</span>
      <span className="del">−{deletions}</span>
      <span className="diffstat-bar" aria-hidden>
        {Array.from({ length: 5 }, (_, i) => (
          <i key={i} className={!total ? '' : i < green ? 'add' : 'del'} />
        ))}
      </span>
    </span>
  );
}

function CommitDetails({ projectId, sha }) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  useEffect(() => {
    let live = true;
    callables
      .getRepoCommit({ projectId, sha })
      .then(({ data }) => live && setState({ loading: false, error: null, data }))
      .catch((err) => live && setState({ loading: false, error: errorMessage(err), data: null }));
    return () => {
      live = false;
    };
  }, [projectId, sha]);

  if (state.loading)
    return (
      <div className="commit-files muted small">
        <Spinner size={14} /> Loading changes…
      </div>
    );
  if (state.error) return <div className="commit-files muted small">{state.error}</div>;
  const { stats, files, fileCount } = state.data;
  return (
    <div className="commit-files">
      <div className="commit-files-head">
        <span>
          {fileCount} {fileCount === 1 ? 'file' : 'files'} changed
        </span>
        <DiffStat additions={stats.additions} deletions={stats.deletions} />
      </div>
      <ul>
        {files.map((f) => (
          <li key={f.name}>
            <span className={`file-status st-${f.status}`} data-tip={f.status}>
              {FILE_STATUS[f.status] || '·'}
            </span>
            {f.url ? (
              <a className="file-name" href={f.url} target="_blank" rel="noreferrer" data-tip={f.previous ? `Renamed from ${f.previous}` : 'Open file on GitHub'}>
                {f.name}
              </a>
            ) : (
              <span className="file-name">{f.name}</span>
            )}
            <span className="file-lines">
              {f.additions > 0 && <span className="add">+{f.additions}</span>}
              {f.deletions > 0 && <span className="del">−{f.deletions}</span>}
            </span>
          </li>
        ))}
      </ul>
      {fileCount > files.length && <p className="muted small">Showing {files.length} of {fileCount} files. See the rest on GitHub.</p>}
    </div>
  );
}

function CommitRow({ commit, projectId, open, onToggle }) {
  const lookup = useUserLookup();
  const [copied, setCopied] = useState(false);
  const appUser = commit.authorUid ? lookup(commit.authorUid) : null;
  const person = appUser || { displayName: commit.authorLogin || commit.authorName, photoURL: commit.authorAvatar };
  const name = appUser?.displayName || commit.authorName;
  const short = commit.sha.slice(0, 7);

  const copy = async (e) => {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(commit.sha);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      /* clipboard unavailable */
    }
  };

  return (
    <li className={`commit-row ${open ? 'open' : ''}`}>
      <div className="commit-main">
        <Avatar user={person} size={30} tip={false} />
        <div className="commit-text">
          <button type="button" className="commit-title" onClick={onToggle} aria-expanded={open}>
            {commit.parents > 1 && <GitMerge size={14} className="commit-merge" />}
            <span>{commit.title || '(no message)'}</span>
          </button>
          {commit.body && <p className="commit-body">{commit.body}</p>}
          <div className="commit-meta">
            <span className="commit-author">{name}</span>
            {commit.authorLogin && name.toLowerCase() !== commit.authorLogin.toLowerCase() && <span className="muted">@{commit.authorLogin}</span>}
            <span className="dot-sep">·</span>
            <span data-tip={fullDate(commit.date)}>committed {formatRelative(commit.date)}</span>
            {commit.verified && (
              <span className="commit-verified" data-tip="Signature verified by GitHub">
                <ShieldCheck size={13} /> Verified
              </span>
            )}
          </div>
        </div>
        <div className="commit-actions">
          <button type="button" className="commit-sha" onClick={copy} data-tip={copied ? 'Copied' : 'Copy full SHA'} aria-label={`Copy commit ${short}`}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            <code>{short}</code>
          </button>
          <a className="btn-icon sm" href={commit.url} target="_blank" rel="noreferrer" data-tip="View on GitHub" aria-label="View commit on GitHub">
            <ExternalLink size={15} />
          </a>
          <button type="button" className={`btn-icon sm commit-expand ${open ? 'on' : ''}`} onClick={onToggle} data-tip={open ? 'Hide changes' : 'Show changed files'} aria-label="Changed files">
            <ChevronDown size={16} />
          </button>
        </div>
      </div>
      {open && <CommitDetails projectId={projectId} sha={commit.sha} />}
    </li>
  );
}

/** The linked repository's commit history, read live from GitHub through the App. */
export default function RepoCommits({ project }) {
  const [branch, setBranch] = useState(null);
  const [state, setState] = useState({ loading: true, more: false, error: null, data: null });
  const [search, setSearch] = useState('');
  const [openSha, setOpenSha] = useState(null);
  const request = useRef(0);

  const load = useCallback(
    async ({ page = 1, refresh = false } = {}) => {
      const id = ++request.current;
      setState((s) => ({ ...s, loading: page === 1, more: page > 1, error: null }));
      try {
        const { data } = await callables.listRepoCommits({ projectId: project.id, branch: branch || undefined, page, refresh });
        if (id !== request.current) return;
        setState((s) => ({
          loading: false,
          more: false,
          error: null,
          data: page === 1 ? data : { ...data, commits: [...(s.data?.commits || []), ...data.commits] },
        }));
      } catch (err) {
        if (id !== request.current) return;
        setState((s) => ({ ...s, loading: false, more: false, error: errorMessage(err) }));
      }
    },
    [project.id, branch],
  );

  useEffect(() => {
    setOpenSha(null);
    load();
  }, [load]);

  const { data, loading, more, error } = state;
  const q = search.trim().toLowerCase();
  const commits = useMemo(
    () => (data?.commits || []).filter((c) => !q || [c.title, c.body, c.authorName, c.authorLogin, c.sha].some((s) => s?.toLowerCase().includes(q))),
    [data, q],
  );
  const groups = useMemo(() => {
    const out = [];
    for (const c of commits) {
      const k = dayKey(c.date);
      if (out.at(-1)?.key !== k) out.push({ key: k, label: formatDayLabel(c.date), items: [] });
      out.at(-1).items.push(c);
    }
    return out;
  }, [commits]);

  const repoUrl = project.repo || (data?.repo && `https://github.com/${data.repo}`);
  const branchUrl = data?.repo && `https://github.com/${data.repo}/commits/${encodeURIComponent(data.branch)}`;

  return (
    <div className="commits">
      <div className="toolbar">
        <SearchInput value={search} onChange={setSearch} placeholder="Search commits, authors, SHA…" />
        <button className="btn-icon" onClick={() => load({ refresh: true })} disabled={loading} data-tip="Refresh" aria-label="Refresh commits">
          <RefreshCw size={16} className={loading ? 'spin' : ''} />
        </button>
        {branchUrl && (
          <a className="btn btn-soft" href={branchUrl} target="_blank" rel="noreferrer" data-tip="Open the history on GitHub">
            <GitHubIcon size={15} />
            <span className="hide-sm">GitHub</span>
          </a>
        )}
      </div>
      {data?.branches?.length > 0 && (
        <div className="filter-chips">
          <Select
            variant="chip"
            label="Branch"
            icon={<GitBranch size={14} />}
            defaultValue={data.defaultBranch}
            value={data.branch}
            onChange={(b) => setBranch(b === data.defaultBranch ? null : b)}
            options={data.branches.map((b) => ({ value: b, label: b === data.defaultBranch ? `${b} (default)` : b }))}
          />
          <span className="muted small commits-count">
            {data.commits.length}
            {data.hasMore ? '+' : ''} {data.commits.length === 1 ? 'commit' : 'commits'}
          </span>
        </div>
      )}

      <div className="scroll-area commits-scroll">
        {loading && !data ? (
          <CenterSpinner />
        ) : error && !data ? (
          <EmptyState
            icon={<GitCommitHorizontal size={30} />}
            title="Couldn’t load commits"
            action={
              <button className="btn btn-soft" onClick={() => load({ refresh: true })}>
                Try again
              </button>
            }
          >
            {error}
          </EmptyState>
        ) : !commits.length ? (
          <EmptyState icon={<GitCommitHorizontal size={30} />} title={q ? 'No matches' : 'No commits yet'}>
            {q ? 'Try a different search. Only loaded commits are searched.' : (
              <>
                Push to{' '}
                {repoUrl ? (
                  <a href={repoUrl} target="_blank" rel="noreferrer">
                    {data?.repo}
                  </a>
                ) : (
                  'the repository'
                )}{' '}
                and the commits show up here.
              </>
            )}
          </EmptyState>
        ) : (
          <div className="commits-list">
            {error && <p className="commits-error small">{error}</p>}
            {groups.map((g) => (
              <section key={g.key} className="commit-day">
                <h3 className="commit-day-head">
                  <GitCommitHorizontal size={15} /> {g.label}
                </h3>
                <ul>
                  {g.items.map((c) => (
                    <CommitRow key={c.sha} commit={c} projectId={project.id} open={openSha === c.sha} onToggle={() => setOpenSha((s) => (s === c.sha ? null : c.sha))} />
                  ))}
                </ul>
              </section>
            ))}
            {data?.hasMore && (
              <div className="commits-more">
                <button className="btn btn-soft" onClick={() => load({ page: data.page + 1 })} disabled={more}>
                  {more ? <Spinner size={14} /> : <FileCode2 size={15} />} Load older commits
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
