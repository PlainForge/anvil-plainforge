import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  CircleCheck,
  CircleDashed,
  CircleDot,
  CircleMinus,
  CircleSlash,
  CircleX,
  Clock,
  ExternalLink,
  FileText,
  GitBranch,
  GitCommitHorizontal,
  Hourglass,
  Loader,
  Package,
  Play,
  RefreshCw,
  RotateCcw,
  Square,
  TimerOff,
  Workflow,
  Zap,
} from 'lucide-react';
import { callables } from '../firebase';
import { useUserLookup } from '../context/DataContext';
import { useToast } from '../context/ToastContext';
import { errorMessage } from '../lib/errors';
import { formatRelative, toDate } from '../lib/time';
import Avatar from '../components/Avatar';
import EmptyState, { CenterSpinner, Spinner } from '../components/EmptyState';
import Modal, { ConfirmModal } from '../components/Modal';
import SearchInput from '../components/SearchInput';
import Select from '../components/Select';
import { GitHubIcon } from '../components/Icons';

/* ───────────── helpers ───────────── */

const STATES = {
  queued: { label: 'Queued', Icon: Clock, cls: 'queued' },
  waiting: { label: 'Waiting', Icon: Hourglass, cls: 'queued' },
  pending: { label: 'Pending', Icon: Clock, cls: 'queued' },
  requested: { label: 'Requested', Icon: Clock, cls: 'queued' },
  in_progress: { label: 'In progress', Icon: Loader, cls: 'running' },
  success: { label: 'Success', Icon: CircleCheck, cls: 'success' },
  failure: { label: 'Failed', Icon: CircleX, cls: 'failure' },
  cancelled: { label: 'Cancelled', Icon: CircleSlash, cls: 'neutral' },
  skipped: { label: 'Skipped', Icon: CircleMinus, cls: 'neutral' },
  timed_out: { label: 'Timed out', Icon: TimerOff, cls: 'failure' },
  action_required: { label: 'Action required', Icon: AlertCircle, cls: 'warn' },
  startup_failure: { label: 'Startup failure', Icon: CircleX, cls: 'failure' },
  stale: { label: 'Stale', Icon: CircleDashed, cls: 'neutral' },
  neutral: { label: 'Neutral', Icon: CircleDot, cls: 'neutral' },
};
const stateOf = (status, conclusion) => STATES[status === 'completed' ? conclusion || 'neutral' : status] || STATES.neutral;
const ACTIVE = new Set(['queued', 'in_progress', 'waiting', 'requested', 'pending']);

const STATUS_FILTERS = [
  { value: 'all', label: 'Any status' },
  { divider: true },
  { value: 'in_progress', label: 'In progress' },
  { value: 'queued', label: 'Queued' },
  { value: 'success', label: 'Success' },
  { value: 'failure', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
];

const EVENT_LABELS = {
  push: 'Push',
  pull_request: 'Pull request',
  pull_request_target: 'Pull request',
  workflow_dispatch: 'Manual',
  schedule: 'Scheduled',
  release: 'Release',
  workflow_run: 'After workflow',
  repository_dispatch: 'API',
  merge_group: 'Merge queue',
};
const eventLabel = (e) => EVENT_LABELS[e] || (e || '').replace(/_/g, ' ');

function formatDuration(ms) {
  if (!(ms >= 0)) return '';
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m ${s % 60}s`;
  return `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m`;
}
const span = (from, to, now) => {
  const a = toDate(from)?.getTime();
  if (!a) return null;
  const b = to ? toDate(to)?.getTime() : now;
  return b ? b - a : null;
};

/** Re-renders every second while `on`, for live durations. */
function useNow(on) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!on) return undefined;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [on]);
  return now;
}

/** Runs `fn` every `ms` while the page is visible (and once when it becomes visible again). */
function usePoll(fn, ms) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!ms) return undefined;
    const t = setInterval(() => document.visibilityState === 'visible' && ref.current(), ms);
    const onVisible = () => document.visibilityState === 'visible' && ref.current();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(t);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [ms]);
}

function StateIcon({ status, conclusion, size = 16 }) {
  const s = stateOf(status, conclusion);
  return (
    <span className={`run-state st-${s.cls}`} data-tip={s.label} aria-label={s.label}>
      <s.Icon size={size} className={s.cls === 'running' ? 'spin-slow' : ''} />
    </span>
  );
}

const formatBytes = (n) => (n < 1024 ? `${n} B` : n < 1048576 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1048576).toFixed(1)} MB`);

/* ───────────── job log ───────────── */

const TS_RE = /^\d{4}-\d\d-\d\dT[\d:.]+Z ?/;
// eslint-disable-next-line no-control-regex
const ANSI_RE = /\x1b\[[0-9;]*[A-Za-z]/g;

function JobLog({ projectId, job }) {
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const boxRef = useRef(null);
  useEffect(() => {
    let live = true;
    callables
      .getJobLog({ projectId, jobId: job.id })
      .then(({ data }) => live && setState({ loading: false, error: null, data }))
      .catch((err) => live && setState({ loading: false, error: errorMessage(err), data: null }));
    return () => {
      live = false;
    };
  }, [projectId, job.id]);
  useEffect(() => {
    if (state.data && boxRef.current) boxRef.current.scrollTop = boxRef.current.scrollHeight;
  }, [state.data]);

  const lines = useMemo(() => {
    if (!state.data?.text) return [];
    return state.data.text
      .split('\n')
      .map((raw) => raw.replace(TS_RE, '').replace(ANSI_RE, ''))
      .filter((l) => !l.startsWith('##[endgroup]'))
      .map((l) => {
        const m = l.match(/^##\[(group|error|warning|notice|command|debug)\](.*)$/);
        return m ? { kind: m[1], text: m[2] } : l.startsWith('[command]') ? { kind: 'command', text: l.slice(9) } : { kind: '', text: l };
      });
  }, [state.data]);

  if (state.loading)
    return (
      <div className="job-log-status">
        <Spinner size={14} /> Loading the log…
      </div>
    );
  if (state.error) return <div className="job-log-status">{state.error}</div>;
  if (!state.data.available)
    return (
      <div className="job-log-status">
        The log isn’t available (it may have expired).{' '}
        <a href={job.url} target="_blank" rel="noreferrer">
          Open on GitHub
        </a>
      </div>
    );
  return (
    <div className="job-log" ref={boxRef}>
      {state.data.truncated && <div className="log-line muted">… earlier output trimmed. The full log is on GitHub.</div>}
      {lines.map((l, i) => (
        <div key={i} className={`log-line ${l.kind ? `log-${l.kind}` : ''}`}>
          <span className="log-no">{i + 1}</span>
          <span className="log-text">{l.text || ' '}</span>
        </div>
      ))}
    </div>
  );
}

/* ───────────── run detail (right side) ───────────── */

function JobCard({ job, projectId, now, defaultOpen }) {
  const [open, setOpen] = useState(defaultOpen);
  const [showLog, setShowLog] = useState(false);
  const active = ACTIVE.has(job.status);
  const s = stateOf(job.status, job.conclusion);
  return (
    <li className={`job-card st-${s.cls} ${open ? 'open' : ''}`}>
      <div className="job-head">
        <button type="button" className="job-toggle" onClick={() => setOpen((o) => !o)} aria-expanded={open}>
          <ChevronRight size={15} className="job-chevron" />
          <StateIcon status={job.status} conclusion={job.conclusion} />
          <span className="job-name">{job.name}</span>
        </button>
        <span className="job-time">{job.startedAt ? formatDuration(span(job.startedAt, active ? null : job.completedAt, now)) : s.label}</span>
        {!active && (
          <button type="button" className={`btn-icon sm ${showLog ? 'on' : ''}`} onClick={() => (setShowLog((v) => !v), setOpen(true))} data-tip={showLog ? 'Hide log' : 'View log'} aria-label="View log">
            <FileText size={15} />
          </button>
        )}
        <a className="btn-icon sm" href={job.url} target="_blank" rel="noreferrer" data-tip={active ? 'Watch live log on GitHub' : 'Open job on GitHub'} aria-label="Open job on GitHub">
          <ExternalLink size={14} />
        </a>
      </div>
      {open && (
        <div className="job-body">
          {(job.runner || job.labels.length > 0) && (
            <p className="job-runner muted small">
              {job.runner ? `Runner ${job.runner}` : 'Waiting for a runner'}
              {job.labels.length > 0 && ` · ${job.labels.join(', ')}`}
            </p>
          )}
          {job.steps.length > 0 ? (
            <ol className="job-steps">
              {job.steps.map((st) => (
                <li key={st.number} className={`job-step ${ACTIVE.has(st.status) && st.status !== 'queued' ? 'current' : ''}`}>
                  <StateIcon status={st.status} conclusion={st.conclusion} size={14} />
                  <span className="step-name">{st.name}</span>
                  <span className="step-time">{st.startedAt && formatDuration(span(st.startedAt, ACTIVE.has(st.status) ? null : st.completedAt, now))}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="muted small">No steps yet.</p>
          )}
          {showLog && <JobLog projectId={projectId} job={job} />}
          {active && <p className="muted small">The log can be read here once the job finishes. Watch it live on GitHub meanwhile.</p>}
        </div>
      )}
    </li>
  );
}

function RunDetail({ projectId, runId, fallback, workflowsById, onBack, onChanged }) {
  const toast = useToast();
  const lookup = useUserLookup();
  const [state, setState] = useState({ loading: true, error: null, data: null });
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [busy, setBusy] = useState(null);

  const load = useCallback(async () => {
    try {
      const { data } = await callables.getWorkflowRun({ projectId, runId });
      setState({ loading: false, error: null, data });
    } catch (err) {
      setState((s) => ({ loading: false, error: errorMessage(err), data: s.data }));
    }
  }, [projectId, runId]);

  useEffect(() => {
    setState({ loading: true, error: null, data: null });
    load();
  }, [load]);

  const run = state.data?.run || fallback;
  const active = run ? ACTIVE.has(run.status) : false;
  usePoll(load, active ? 4000 : 0);
  // One more load right after a run finishes, so the final job states and artifacts show.
  const wasActive = useRef(active);
  useEffect(() => {
    if (wasActive.current && !active) load();
    wasActive.current = active;
  }, [active, load]);
  const now = useNow(active);

  const control = async (action) => {
    setBusy(action);
    try {
      await callables.controlWorkflowRun({ projectId, runId, action });
      toast.success(action === 'cancel' ? 'Cancelling the run' : 'Run restarted');
      setConfirmCancel(false);
      setTimeout(() => {
        load();
        onChanged();
      }, 1500);
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(null);
    }
  };

  if (!run) return state.error ? <EmptyState icon={<Workflow size={30} />} title="Couldn’t load this run">{state.error}</EmptyState> : <CenterSpinner />;

  const s = stateOf(run.status, run.conclusion);
  const jobs = state.data?.jobs || [];
  const artifacts = state.data?.artifacts || [];
  const failed = run.status === 'completed' && ['failure', 'cancelled', 'timed_out', 'startup_failure'].includes(run.conclusion);
  const actor = run.actorUid ? lookup(run.actorUid) : { displayName: run.actorLogin, photoURL: run.actorAvatar };
  const workflow = workflowsById[run.workflowId];
  const repoBase = run.url?.split('/actions/')[0];

  return (
    <div className={`run-detail st-${s.cls}`}>
      <div className="run-detail-head">
        <button type="button" className="btn-icon run-back" onClick={onBack} aria-label="Back to runs">
          <ChevronLeft size={18} />
        </button>
        <StateIcon status={run.status} conclusion={run.conclusion} size={22} />
        <div className="grow min0">
          <h2 className="run-detail-title">{run.title}</h2>
          <p className="muted small">
            {workflow?.name || run.name} · run #{run.runNumber}
            {run.attempt > 1 && ` · attempt ${run.attempt}`}
          </p>
        </div>
        <div className="run-detail-actions">
          {active ? (
            <button className="btn btn-soft" onClick={() => setConfirmCancel(true)} disabled={!!busy}>
              <Square size={14} /> Cancel
            </button>
          ) : (
            <>
              {failed && jobs.some((j) => j.conclusion === 'failure') && (
                <button className="btn btn-soft" onClick={() => control('rerunFailed')} disabled={!!busy} data-tip="Re-run failed jobs" aria-label="Re-run failed jobs">
                  {busy === 'rerunFailed' ? <Spinner size={14} /> : <RotateCcw size={15} />} <span className="hide-sm">Re-run failed</span>
                </button>
              )}
              <button className="btn btn-soft" onClick={() => control('rerun')} disabled={!!busy} data-tip="Re-run all jobs" aria-label="Re-run all jobs">
                {busy === 'rerun' ? <Spinner size={14} /> : <RefreshCw size={15} />} <span className="hide-sm">Re-run</span>
              </button>
            </>
          )}
          <a className="btn-icon" href={run.url} target="_blank" rel="noreferrer" data-tip="Open run on GitHub" aria-label="Open run on GitHub">
            <GitHubIcon size={16} />
          </a>
        </div>
      </div>

      <div className="scroll-area run-detail-body">
        {active && (
          <div className="run-live">
            <span className="live-dot" /> Live · {s.label.toLowerCase()} for {formatDuration(span(run.startedAt, null, now))}. Updates every few seconds.
          </div>
        )}
        {state.error && <p className="commits-error small">{state.error}</p>}

        <dl className="run-facts">
          <div>
            <dt>Status</dt>
            <dd className={`st-text st-${s.cls}`}>{s.label}</dd>
          </div>
          <div>
            <dt>Duration</dt>
            <dd>{formatDuration(span(run.startedAt, active ? null : run.updatedAt, now)) || '—'}</dd>
          </div>
          <div>
            <dt>Triggered by</dt>
            <dd className="run-actor">
              <Avatar user={actor} size={18} tip={false} />
              <span>
                {actor.displayName}
                {run.viaApp && <span className="muted"> in Anvil</span>}
              </span>
            </dd>
          </div>
          <div>
            <dt>Event</dt>
            <dd>
              {eventLabel(run.event)}
              {run.pullRequests.length > 0 &&
                run.pullRequests.map((n) => (
                  <a key={n} className="run-pr" href={`${repoBase}/pull/${n}`} target="_blank" rel="noreferrer">
                    #{n}
                  </a>
                ))}
            </dd>
          </div>
          <div>
            <dt>Branch</dt>
            <dd>
              <span className="branch-chip">
                <GitBranch size={12} /> {run.branch || '—'}
              </span>
            </dd>
          </div>
          <div>
            <dt>Started</dt>
            <dd data-tip={toDate(run.startedAt)?.toLocaleString()}>{formatRelative(run.startedAt)}</dd>
          </div>
          <div className="wide">
            <dt>Commit</dt>
            <dd className="run-commit">
              <a href={`${repoBase}/commit/${run.sha}`} target="_blank" rel="noreferrer" className="commit-sha-link">
                <GitCommitHorizontal size={13} /> <code>{run.sha?.slice(0, 7)}</code>
              </a>
              <span className="run-commit-msg">{run.commitMessage.split('\n')[0] || '—'}</span>
            </dd>
          </div>
        </dl>

        <h3 className="run-section-head">
          Jobs <span className="muted">{jobs.length || ''}</span>
        </h3>
        {state.loading && !state.data ? (
          <div className="job-log-status">
            <Spinner size={14} /> Loading jobs…
          </div>
        ) : jobs.length === 0 ? (
          <p className="muted small">{active ? 'Waiting for jobs to start…' : 'This run has no jobs.'}</p>
        ) : (
          <ul className="job-list">
            {jobs.map((j) => (
              <JobCard key={j.id} job={j} projectId={projectId} now={now} defaultOpen={ACTIVE.has(j.status) || j.conclusion === 'failure' || jobs.length === 1} />
            ))}
          </ul>
        )}

        {artifacts.length > 0 && (
          <>
            <h3 className="run-section-head">
              Artifacts <span className="muted">{artifacts.length}</span>
            </h3>
            <ul className="artifact-list">
              {artifacts.map((a) => (
                <li key={a.id}>
                  <Package size={15} />
                  <span className="grow">{a.name}</span>
                  <span className="muted small">{a.expired ? 'Expired' : formatBytes(a.size)}</span>
                  {!a.expired && (
                    <a className="btn-icon sm" href={`${run.url}/artifacts/${a.id}`} target="_blank" rel="noreferrer" data-tip="Download on GitHub" aria-label="Download on GitHub">
                      <ExternalLink size={14} />
                    </a>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <ConfirmModal open={confirmCancel} onClose={() => setConfirmCancel(false)} onConfirm={() => control('cancel')} busy={busy === 'cancel'} danger title="Cancel this run?" confirmLabel="Cancel run">
        <p>
          {run.name} #{run.runNumber} stops on GitHub. Jobs that already finished keep their results.
        </p>
      </ConfirmModal>
    </div>
  );
}

/* ───────────── run workflow ───────────── */

function RunWorkflowModal({ open, onClose, projectId, workflows, branches, defaultBranch, initialWorkflow, onStarted }) {
  const toast = useToast();
  const runnable = workflows.filter((w) => w.dispatch);
  const [workflowId, setWorkflowId] = useState(null);
  const [ref, setRef] = useState(defaultBranch);
  const [inputs, setInputs] = useState({});
  const [busy, setBusy] = useState(false);
  const workflow = runnable.find((w) => w.id === workflowId);

  useEffect(() => {
    if (!open) return;
    const first = runnable.find((w) => w.id === initialWorkflow) || runnable[0];
    setWorkflowId(first?.id ?? null);
    setRef(defaultBranch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    setInputs(Object.fromEntries((workflow?.inputs || []).map((i) => [i.key, i.type === 'boolean' ? i.default === 'true' : i.default])));
  }, [workflow]);

  const missing = (workflow?.inputs || []).filter((i) => i.required && i.type !== 'boolean' && !String(inputs[i.key] ?? '').trim());

  const start = async () => {
    setBusy(true);
    try {
      await callables.runWorkflow({ projectId, workflowId, ref, inputs });
      toast.success(`Started ${workflow.name} on ${ref}`);
      onStarted(workflowId);
      onClose();
    } catch (err) {
      toast.error(err);
    } finally {
      setBusy(false);
    }
  };

  const branchOptions = (branches.length ? branches : [defaultBranch]).map((b) => ({ value: b, label: b === defaultBranch ? `${b} (default)` : b }));

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Run workflow"
      size="md"
      footer={
        <>
          <button className="btn btn-ghost" onClick={onClose}>
            Cancel
          </button>
          <button className="btn btn-primary" onClick={start} disabled={busy || !workflow || !ref || missing.length > 0}>
            {busy ? <Spinner size={14} /> : <Play size={15} />} Run workflow
          </button>
        </>
      }
    >
      {runnable.length === 0 ? (
        <p className="muted">
          None of this repository’s workflows can be run by hand. A workflow needs <code>workflow_dispatch</code> under <code>on:</code> in its file.
        </p>
      ) : (
        <div className="form">
          <div className="field">
            <span className="label">Workflow</span>
            <Select value={workflowId} onChange={setWorkflowId} options={runnable.map((w) => ({ value: w.id, label: w.name, hint: w.path.replace('.github/workflows/', '') }))} />
          </div>
          <div className="field">
            <span className="label">Branch</span>
            <Select value={ref} onChange={setRef} icon={<GitBranch size={15} />} options={branchOptions} />
          </div>
          {(workflow?.inputs || []).map((i) => (
            <div key={i.key} className="field">
              {i.type === 'boolean' ? (
                <label className="toggle-row">
                  <span className="grow">
                    <strong className="block">{i.key}</strong>
                    {i.description && <span className="muted small">{i.description}</span>}
                  </span>
                  <input type="checkbox" className="switch" checked={!!inputs[i.key]} onChange={(e) => setInputs((s) => ({ ...s, [i.key]: e.target.checked }))} />
                </label>
              ) : (
                <>
                  <span className="label">
                    {i.key} {!i.required && <span className="optional">optional</span>}
                  </span>
                  {i.type === 'choice' && i.options.length ? (
                    <Select value={inputs[i.key]} onChange={(v) => setInputs((s) => ({ ...s, [i.key]: v }))} options={i.options.map((o) => ({ value: o, label: o }))} />
                  ) : (
                    <input
                      className="input"
                      type={i.type === 'number' ? 'number' : 'text'}
                      value={inputs[i.key] ?? ''}
                      onChange={(e) => setInputs((s) => ({ ...s, [i.key]: e.target.value }))}
                      placeholder={i.type === 'environment' ? 'Environment name' : ''}
                    />
                  )}
                  {i.description && <span className="hint">{i.description}</span>}
                </>
              )}
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

/* ───────────── the tab ───────────── */

function useCollapsedGroups(projectId) {
  const key = `apf-actions-collapsed-${projectId}`;
  const [set, setSet] = useState(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(key) || '[]'));
    } catch {
      return new Set();
    }
  });
  const toggle = useCallback(
    (id) =>
      setSet((prev) => {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        try {
          localStorage.setItem(key, JSON.stringify([...next]));
        } catch {
          /* storage unavailable */
        }
        return next;
      }),
    [key],
  );
  const setAll = useCallback(
    (ids) => {
      const next = new Set(ids);
      try {
        localStorage.setItem(key, JSON.stringify([...next]));
      } catch {
        /* storage unavailable */
      }
      setSet(next);
    },
    [key],
  );
  return [set, toggle, setAll];
}

/** GitHub Actions of the linked repository: runs grouped by workflow on the left, the focused run on the right. */
export default function RepoActions({ project }) {
  const lookup = useUserLookup();
  const [workflowFilter, setWorkflowFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [state, setState] = useState({ loading: true, more: false, error: null, data: null });
  const [selectedId, setSelectedId] = useState(null);
  const [showDetail, setShowDetail] = useState(false); // phones: one pane at a time
  const [running, setRunning] = useState(null); // run-workflow modal: preselected workflow id or 'any'
  const [expectRun, setExpectRun] = useState(0); // until this time, poll fast for a just-started run
  const [collapsed, toggleGroup, setCollapsedAll] = useCollapsedGroups(project.id);
  const seenActive = useRef(new Set());
  const request = useRef(0);

  const load = useCallback(
    async ({ page = 1, refresh = false } = {}) => {
      const id = ++request.current;
      if (page > 1) setState((s) => ({ ...s, more: true }));
      try {
        const { data } = await callables.listActions({
          projectId: project.id,
          workflowId: workflowFilter === 'all' ? null : workflowFilter,
          status: statusFilter === 'all' ? null : statusFilter,
          page,
          refresh,
        });
        if (id !== request.current) return;
        setState((s) => {
          if (page === 1 && s.data && s.data.page > 1) {
            // Polling keeps the older pages already loaded.
            const fresh = new Set(data.runs.map((r) => r.id));
            return { loading: false, more: false, error: null, data: { ...s.data, ...data, page: s.data.page, runs: [...data.runs, ...s.data.runs.filter((r) => !fresh.has(r.id))] } };
          }
          return { loading: false, more: false, error: null, data: page === 1 ? data : { ...data, runs: [...(s.data?.runs || []), ...data.runs] } };
        });
      } catch (err) {
        if (id !== request.current) return;
        setState((s) => ({ ...s, loading: false, more: false, error: errorMessage(err) }));
      }
    },
    [project.id, workflowFilter, statusFilter],
  );

  useEffect(() => {
    setState((s) => ({ ...s, loading: true, data: s.data && { ...s.data, page: 1 } }));
    load();
  }, [load]);

  const { data, loading, more, error } = state;
  const runs = useMemo(() => data?.runs || [], [data]);
  const anyActive = runs.some((r) => r.active);
  usePoll(load, Date.now() < expectRun ? 2500 : anyActive ? 5000 : 30000);
  useEffect(() => {
    if (!expectRun) return undefined;
    const t = setTimeout(() => setExpectRun(0), Math.max(0, expectRun - Date.now()));
    return () => clearTimeout(t);
  }, [expectRun]);

  // Focus: a run that just became active takes the right side (unless another live run is being watched);
  // otherwise the newest active run, otherwise the latest run.
  useEffect(() => {
    if (!runs.length) return;
    const newlyActive = runs.find((r) => r.active && !seenActive.current.has(r.id));
    runs.forEach((r) => r.active && seenActive.current.add(r.id));
    const current = runs.find((r) => r.id === selectedId);
    if (newlyActive && !current?.active) {
      setSelectedId(newlyActive.id);
      return;
    }
    if (!selectedId) setSelectedId((runs.find((r) => r.active) || runs[0]).id);
  }, [runs, selectedId]);

  const workflows = useMemo(() => data?.workflows || [], [data]);
  const workflowsById = useMemo(() => Object.fromEntries(workflows.map((w) => [w.id, w])), [workflows]);
  const q = search.trim().toLowerCase();
  const visible = useMemo(
    () =>
      runs.filter((r) => {
        if (!q) return true;
        const who = r.actorUid ? lookup(r.actorUid).displayName : r.actorLogin;
        return [r.title, r.name, r.branch, who, r.actorLogin, r.event, eventLabel(r.event), `#${r.runNumber}`, r.sha?.slice(0, 7), r.commitMessage].some((v) => v?.toLowerCase().includes(q));
      }),
    [runs, q, lookup],
  );
  const groups = useMemo(() => {
    const map = new Map();
    for (const r of visible) {
      if (!map.has(r.workflowId)) map.set(r.workflowId, { id: r.workflowId, name: workflowsById[r.workflowId]?.name || r.name, runs: [] });
      map.get(r.workflowId).runs.push(r);
    }
    return [...map.values()];
  }, [visible, workflowsById]);

  const selectedRun = runs.find((r) => r.id === selectedId) || null;
  const dispatchable = workflows.some((w) => w.dispatch);
  const allCollapsed = groups.length > 0 && groups.every((g) => collapsed.has(String(g.id)));
  const now = useNow(anyActive);

  const pick = (id) => {
    setSelectedId(id);
    setShowDetail(true);
  };

  const onStarted = () => {
    setExpectRun(Date.now() + 45000);
    setTimeout(() => load(), 1500);
  };

  return (
    <div className={`actions-view ${showDetail ? 'show-detail' : ''}`}>
      <aside className="actions-list">
        <div className="actions-tools">
          <div className="notes-search-row">
            <SearchInput value={search} onChange={setSearch} placeholder="Search runs, branches, people…" />
            <button className="btn-icon sm" onClick={() => load({ refresh: true })} disabled={loading} data-tip="Refresh" aria-label="Refresh runs">
              <RefreshCw size={15} className={loading ? 'spin' : ''} />
            </button>
          </div>
          <div className="actions-filters">
            <Select
              variant="chip"
              label="Workflow"
              icon={<Workflow size={14} />}
              defaultValue="all"
              value={workflowFilter}
              onChange={setWorkflowFilter}
              options={[{ value: 'all', label: 'All workflows' }, { divider: true }, ...workflows.map((w) => ({ value: w.id, label: w.name, hint: w.state !== 'active' ? 'disabled' : undefined }))]}
            />
            <Select variant="chip" label="Status" defaultValue="all" value={statusFilter} onChange={setStatusFilter} options={STATUS_FILTERS} />
            {groups.length > 1 && (
              <button type="button" className="col-pick" onClick={() => setCollapsedAll(allCollapsed ? [] : groups.map((g) => String(g.id)))}>
                {allCollapsed ? 'Expand all' : 'Collapse all'}
              </button>
            )}
          </div>
          {dispatchable && (
            <button className="btn btn-primary actions-run-btn" onClick={() => setRunning(workflowFilter === 'all' ? 'any' : workflowFilter)}>
              <Play size={15} /> Run workflow
            </button>
          )}
        </div>

        <div className="scroll-area actions-groups">
          {loading && !data ? (
            <CenterSpinner />
          ) : error && !data ? (
            <EmptyState
              icon={<Workflow size={28} />}
              title="Couldn’t load workflows"
              action={
                <button className="btn btn-soft" onClick={() => load({ refresh: true })}>
                  Try again
                </button>
              }
            >
              {error}
            </EmptyState>
          ) : groups.length === 0 ? (
            <EmptyState icon={<Workflow size={28} />} title={q || workflowFilter !== 'all' || statusFilter !== 'all' ? 'No matching runs' : workflows.length ? 'No runs yet' : 'No workflows'}>
              {q || workflowFilter !== 'all' || statusFilter !== 'all'
                ? 'Try a different search or filter.'
                : workflows.length
                  ? 'Runs show up here as soon as a workflow starts.'
                  : 'Add a workflow file under .github/workflows in the repository.'}
            </EmptyState>
          ) : (
            <>
              {error && <p className="commits-error small">{error}</p>}
              {groups.map((g) => {
                const isCollapsed = collapsed.has(String(g.id));
                const w = workflowsById[g.id];
                const live = g.runs.filter((r) => r.active).length;
                return (
                  <section key={g.id} className={`wf-group ${isCollapsed ? 'collapsed' : ''}`}>
                    <div className="wf-head">
                      <button type="button" className="wf-toggle" onClick={() => toggleGroup(String(g.id))} aria-expanded={!isCollapsed}>
                        <ChevronDown size={15} className="wf-chevron" />
                        <span className="wf-name">{g.name}</span>
                        {live > 0 && (
                          <span className="wf-live">
                            <span className="live-dot" /> {live} running
                          </span>
                        )}
                        <span className="wf-count">{g.runs.length}</span>
                      </button>
                      {w?.dispatch && (
                        <button type="button" className="btn-icon sm" onClick={() => setRunning(g.id)} data-tip={`Run ${g.name}`} aria-label={`Run ${g.name}`}>
                          <Play size={14} />
                        </button>
                      )}
                    </div>
                    {!isCollapsed && (
                      <ul className="wf-runs">
                        {g.runs.map((r) => {
                          const who = r.actorUid ? lookup(r.actorUid) : { displayName: r.actorLogin, photoURL: r.actorAvatar };
                          return (
                            <li key={r.id}>
                              <button type="button" className={`run-row ${r.id === selectedId ? 'selected' : ''} ${r.active ? 'active' : ''}`} onClick={() => pick(r.id)}>
                                <StateIcon status={r.status} conclusion={r.conclusion} />
                                <span className="run-main">
                                  <span className="run-title">{r.title}</span>
                                  <span className="run-meta">
                                    <span>#{r.runNumber}</span>
                                    <span className="branch-chip">
                                      <GitBranch size={11} /> {r.branch}
                                    </span>
                                    <span>{eventLabel(r.event)}</span>
                                  </span>
                                </span>
                                <span className="run-side">
                                  <Avatar user={who} size={18} tip={false} />
                                  <span className="run-when">
                                    {r.active ? (
                                      <span className="run-elapsed">
                                        <Zap size={11} /> {formatDuration(span(r.startedAt, null, now))}
                                      </span>
                                    ) : (
                                      formatRelative(r.createdAt)
                                    )}
                                  </span>
                                </span>
                              </button>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </section>
                );
              })}
              {data?.hasMore && (
                <div className="commits-more">
                  <button className="btn btn-soft sm" onClick={() => load({ page: data.page + 1 })} disabled={more}>
                    {more && <Spinner size={13} />} Load older runs
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </aside>

      <section className="actions-focus">
        {selectedId ? (
          <RunDetail
            key={selectedId}
            projectId={project.id}
            runId={selectedId}
            fallback={selectedRun}
            workflowsById={workflowsById}
            onBack={() => setShowDetail(false)}
            onChanged={() => {
              setExpectRun(Date.now() + 30000);
              load();
            }}
          />
        ) : loading ? (
          <CenterSpinner />
        ) : (
          <EmptyState icon={<Workflow size={30} />} title="Pick a run">
            Choose a run on the left to see its jobs and steps.
          </EmptyState>
        )}
      </section>

      {data && (
        <RunWorkflowModal
          open={!!running}
          onClose={() => setRunning(null)}
          projectId={project.id}
          workflows={workflows}
          branches={data.branches || []}
          defaultBranch={data.defaultBranch}
          initialWorkflow={running === 'any' ? null : running}
          onStarted={onStarted}
        />
      )}
    </div>
  );
}
