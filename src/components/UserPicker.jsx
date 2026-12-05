import { Check } from 'lucide-react';
import Avatar from './Avatar';
import RoleBadge from './RoleBadge';

/** Multi-select list of users, used for project members and task assignees. */
export default function UserPicker({ users, selected, onChange, emptyText = 'No users available.', className = '' }) {
  const toggle = (id) => onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  if (!users.length) return <p className="muted small">{emptyText}</p>;
  return (
    <div className={`user-picker ${className}`}>
      {users.map((u) => {
        const on = selected.includes(u.id);
        return (
          <button type="button" key={u.id} className={`picker-row ${on ? 'on' : ''}`} onClick={() => toggle(u.id)}>
            <Avatar user={u} size={28} />
            <span className="picker-name">{u.displayName}</span>
            <RoleBadge role={u.role} compact />
            <span className="check">{on && <Check size={14} strokeWidth={3} />}</span>
          </button>
        );
      })}
    </div>
  );
}
