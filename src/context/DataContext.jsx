import { createContext, useCallback, useContext, useMemo } from 'react';
import { collection, orderBy, query } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from './AuthContext';
import { useQuerySnapshot } from '../hooks/useFirestore';
import { isManagerRole, roleRank } from '../lib/roles';
import { isOnline } from '../lib/time';
import { useNow } from '../hooks/useNow';

const DataContext = createContext(null);

export function DataProvider({ children }) {
  const { profile } = useAuth();
  const isOwner = profile.role === 'owner';
  const isManager = isManagerRole(profile.role);
  const now = useNow(30_000);

  const users = useQuerySnapshot(() => collection(db, 'users'), []);
  const projects = useQuerySnapshot(() => query(collection(db, 'projects'), orderBy('name')), []);
  const leaveRequests = useQuerySnapshot(() => (isOwner ? collection(db, 'leaveRequests') : null), [isOwner]);

  const value = useMemo(() => {
    const activeUsers = users.data
      .filter((u) => !u.removed)
      .map((u) => ({ ...u, isOnline: isOnline(u, now) }))
      .sort(
        (a, b) =>
          Number(b.isOnline) - Number(a.isOnline) ||
          roleRank(b.role) - roleRank(a.role) ||
          (a.displayName || '').localeCompare(b.displayName || ''),
      );
    const usersById = Object.fromEntries(users.data.map((u) => [u.id, { ...u, isOnline: isOnline(u, now) }]));
    const projectById = Object.fromEntries(projects.data.map((p) => [p.id, p]));
    const canAccessProject = (p) => !!p && (isManager || (p.members || []).includes(profile.id));
    const myProjects = projects.data.filter(canAccessProject);
    const pendingLeaveRequests = leaveRequests.data.filter((r) => r.status === 'pending');
    return {
      loading: users.loading || projects.loading,
      users: activeUsers,
      usersById,
      projects: projects.data,
      projectsLoading: projects.loading,
      projectById,
      myProjects,
      canAccessProject,
      isManager,
      isOwner,
      pendingLeaveRequests,
      now,
    };
  }, [users, projects, leaveRequests, isManager, isOwner, profile.id, now]);

  return <DataContext.Provider value={value}>{children}</DataContext.Provider>;
}

export function useData() {
  return useContext(DataContext);
}

export function useUserLookup() {
  const { usersById } = useData();
  return useCallback(
    (uid) => usersById[uid] || { id: uid, displayName: 'Unknown user', role: 'contributor', removed: true },
    [usersById],
  );
}
