import { Link } from 'react-router';
import { isManagerRole, roleRank } from '../lib/roles';
import Avatar from './Avatar';
import Modal from './Modal';
import RoleBadge from './RoleBadge';

/** A project's people: owners and co-owners (in every project, owners first), then its contributors. */
export function projectPeople(project, users) {
  const active = users.filter((u) => !u.removed);
  const byName = (a, b) => a.displayName.localeCompare(b.displayName);
  return {
    managers: active.filter((u) => isManagerRole(u.role)).sort((a, b) => roleRank(b.role) - roleRank(a.role) || byName(a, b)),
    contributors: active.filter((u) => !isManagerRole(u.role) && (project?.members || []).includes(u.id)).sort(byName),
  };
}

function PersonRow({ user, onOpen }) {
  return (
    <Link to={`/users/${user.id}`} className="picker-row member-row" onClick={onOpen}>
      <Avatar user={user} size={28} status tip={false} />
      <span className="picker-name">{user.displayName}</span>
      <RoleBadge role={user.role} compact />
    </Link>
  );
}

/** The owners and co-owners group. They can open every project, so they aren't chosen per project. */
export function ProjectMemberGroups({ managers, contributors, onOpen }) {
  return (
    <>
      <h4 className="member-group-head">
        Owners and co-owners <span className="count-pill">{managers.length}</span>
      </h4>
      <p className="muted small mb">In every project.</p>
      <div className="user-picker member-list">
        {managers.map((u) => (
          <PersonRow key={u.id} user={u} onOpen={onOpen} />
        ))}
      </div>
      {contributors && (
        <>
          <h4 className="member-group-head">
            Contributors <span className="count-pill">{contributors.length}</span>
          </h4>
          {contributors.length ? (
            <div className="user-picker member-list">
              {contributors.map((u) => (
                <PersonRow key={u.id} user={u} onOpen={onOpen} />
              ))}
            </div>
          ) : (
            <p className="muted small">No contributors in this project yet.</p>
          )}
        </>
      )}
    </>
  );
}

/** Everyone in a project, for people who can't manage it. */
export default function ProjectMembersModal({ open, onClose, project, users }) {
  const { managers, contributors } = projectPeople(project, users);
  return (
    <Modal open={open} onClose={onClose} title={`${project.name} members`}>
      <ProjectMemberGroups managers={managers} contributors={contributors} onOpen={onClose} />
    </Modal>
  );
}
