export const ROLES = {
  owner: { label: 'Owner', rank: 3 },
  coowner: { label: 'Co-Owner', rank: 2 },
  contributor: { label: 'Contributor', rank: 1 },
};

export const roleRank = (role) => ROLES[role]?.rank ?? 0;
export const roleLabel = (role) => ROLES[role]?.label ?? 'Unknown';
export const isManagerRole = (role) => roleRank(role) >= 2;

/** Co-owners and above can manage users strictly below their own role. */
export const canManageUser = (viewer, target) =>
  !!viewer && !!target && viewer.id !== target.id && isManagerRole(viewer.role) && roleRank(viewer.role) > roleRank(target.role);
