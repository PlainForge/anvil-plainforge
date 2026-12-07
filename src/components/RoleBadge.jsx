import { Crown, ShieldCheck, User } from 'lucide-react';
import { roleLabel } from '../lib/roles';

const ICONS = { owner: Crown, coowner: ShieldCheck, contributor: User };

export default function RoleBadge({ role, compact = false }) {
  const Icon = ICONS[role] || User;
  return (
    <span className={`badge role-${role}`} data-tip={roleLabel(role)}>
      <Icon size={12} strokeWidth={2.4} />
      {!compact && roleLabel(role)}
    </span>
  );
}
