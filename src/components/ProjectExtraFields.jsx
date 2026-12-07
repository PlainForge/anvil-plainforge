import { PROJECT_FEATURES, PROJECT_TYPES, canLinkDrive, hasRepo } from '../lib/constants';
import { driveFolderId } from '../lib/drive';
import RepoSelect from './RepoSelect';

export const DEFAULT_FEATURES = { tasks: true, library: false, chat: true };

/** Form state for the optional parts of a project (shared by "Create project" and project settings). */
export function extraFormFrom(project) {
  return {
    link: project?.link || '',
    repo: project?.repo ? { url: project.repo, fullName: project.repoFullName || '' } : null,
    driveFolder: project?.driveFolder || '',
    features: { ...DEFAULT_FEATURES, ...(project?.features || {}) },
  };
}

/** Firestore fields for the optional parts of a project of this type. */
export function extraDataFrom(type, form) {
  const data = {};
  if (type === 'custom') data.features = { tasks: !!form.features.tasks, library: !!form.features.library, chat: !!form.features.chat };
  if (hasRepo(type)) {
    data.link = form.link.trim();
    data.repo = form.repo?.url?.trim() || '';
    data.repoFullName = form.repo?.url ? form.repo.fullName || '' : '';
  }
  if (canLinkDrive(type, form.features)) data.driveFolder = form.driveFolder.trim().slice(0, 2000);
  return data;
}

export const extraFormInvalid = (type, form) => !!form.driveFolder?.trim() && canLinkDrive(type, form.features) && !driveFolderId(form.driveFolder);

/** Sections (custom projects), site link, repository and Google Drive folder. */
export default function ProjectExtraFields({ type, form, setForm }) {
  const meta = PROJECT_TYPES[type] || {};
  const set = (k) => (e) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const folderInvalid = extraFormInvalid(type, form);

  return (
    <>
      {type === 'custom' && (
        <div className="field">
          <span className="label">Sections</span>
          <div className="toggle-list">
            {Object.entries(PROJECT_FEATURES).map(([key, f]) => (
              <label key={key} className="toggle-row">
                <span className="grow">
                  <strong className="block">{f.label}</strong>
                  <span className="muted small">{f.blurb}</span>
                </span>
                <input
                  type="checkbox"
                  className="switch"
                  checked={!!form.features[key]}
                  onChange={(e) => setForm((s) => ({ ...s, features: { ...s.features, [key]: e.target.checked } }))}
                />
              </label>
            ))}
          </div>
        </div>
      )}
      {meta.linkLabel && (
        <label className="field">
          <span className="label">
            {meta.linkLabel} <span className="optional">optional</span>
          </span>
          <input className="input" type="url" value={form.link} onChange={set('link')} placeholder={meta.linkPlaceholder} />
        </label>
      )}
      {hasRepo(type) && (
        <div className="field">
          <span className="label">
            Repository <span className="optional">optional · its issues become tasks</span>
          </span>
          <RepoSelect value={form.repo} onChange={(repo) => setForm((f) => ({ ...f, repo }))} />
        </div>
      )}
      {canLinkDrive(type, form.features) && (
        <label className="field">
          <span className="label">
            Google Drive folder <span className="optional">optional · browse it when adding videos</span>
          </span>
          <input
            className={`input ${folderInvalid ? 'invalid' : ''}`}
            type="url"
            value={form.driveFolder}
            onChange={set('driveFolder')}
            placeholder="https://drive.google.com/drive/folders/…"
          />
          {folderInvalid && <span className="field-error">That doesn't look like a Google Drive folder link.</span>}
        </label>
      )}
    </>
  );
}
