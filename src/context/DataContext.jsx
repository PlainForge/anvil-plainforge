import { createContext, useCallback, useContext, useMemo } from 'react';
import { arrayRemove, arrayUnion, collection, deleteDoc, doc, limit, orderBy, query, serverTimestamp, setDoc, updateDoc, writeBatch } from 'firebase/firestore';
import { db } from '../firebase';
import { useAuth } from './AuthContext';
import { useDocSnapshot, useQuerySnapshot } from '../hooks/useFirestore';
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
  const notifications = useQuerySnapshot(
    () => query(collection(db, 'notifications', profile.id, 'items'), orderBy('createdAt', 'desc'), limit(60)),
    [profile.id],
  );
  const userState = useDocSnapshot(() => doc(db, 'userState', profile.id), [profile.id]);

  // Notification and tracking actions. Failures are rare and not worth interrupting anyone for.
  const actions = useMemo(() => {
    const itemRef = (id) => doc(db, 'notifications', profile.id, 'items', id);
    const stateRef = doc(db, 'userState', profile.id);
    return {
      markRead: (n) => (n && !n.read ? updateDoc(itemRef(n.id), { read: true }).catch(() => {}) : Promise.resolve()),
      dismiss: (n) => deleteDoc(itemRef(n.id)).catch(() => {}),
      markAllRead: async (list) => {
        const unread = list.filter((n) => !n.read);
        for (let i = 0; i < unread.length; i += 400) {
          const batch = writeBatch(db);
          unread.slice(i, i + 400).forEach((n) => batch.update(itemRef(n.id), { read: true }));
          await batch.commit().catch(() => {});
        }
      },
      clearAll: async (list) => {
        for (let i = 0; i < list.length; i += 400) {
          const batch = writeBatch(db);
          list.slice(i, i + 400).forEach((n) => batch.delete(itemRef(n.id)));
          await batch.commit().catch(() => {});
        }
      },
      /** Tracked tasks are stored as "projectId/taskId". */
      setTracked: (projectId, taskId, on) =>
        setDoc(stateRef, { tracked: on ? arrayUnion(`${projectId}/${taskId}`) : arrayRemove(`${projectId}/${taskId}`), updatedAt: serverTimestamp() }, { merge: true }),
    };
  }, [profile.id]);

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
      ...actions,
      notifications: notifications.data,
      unreadCount: notifications.data.filter((n) => !n.read).length,
      tracked: userState.data?.tracked || [],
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
  }, [users, projects, leaveRequests, notifications, userState, actions, isManager, isOwner, profile.id, now]);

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
