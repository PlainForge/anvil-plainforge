import { useState } from 'react';

function initials(name = '?') {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '?') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase();
}

export default function Avatar({ user, size = 32, status = false, className = '', tip = true }) {
  const [failed, setFailed] = useState(false);
  const name = user?.displayName || user?.githubLogin || '?';
  return (
    <span className={`avatar ${className}`} style={{ width: size, height: size, fontSize: Math.max(10, size * 0.38) }} data-tip={tip ? name : undefined}>
      {user?.photoURL && !failed ? (
        <img src={user.photoURL} alt="" loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <span className="avatar-initials">{initials(name)}</span>
      )}
      {status && <span className={`presence ${user?.isOnline ? 'on' : ''}`} />}
    </span>
  );
}

export function AvatarStack({ users, max = 4, size = 24 }) {
  const shown = users.slice(0, max);
  const rest = users.length - shown.length;
  return (
    <span className="avatar-stack">
      {shown.map((u) => (
        <Avatar key={u.id} user={u} size={size} />
      ))}
      {rest > 0 && (
        <span className="avatar avatar-more" style={{ width: size, height: size, fontSize: size * 0.4 }}>
          +{rest}
        </span>
      )}
    </span>
  );
}
