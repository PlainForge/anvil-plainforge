import { useEffect, useMemo, useState } from 'react';
import { collection, onSnapshot } from 'firebase/firestore';
import { db } from '../firebase';

/**
 * Live tasks of several projects at once (one listener per project), for the overview.
 * Each task carries its `projectId`. Returns { tasks, loading }.
 */
export function useAllTasks(projectIds) {
  const key = [...projectIds].sort().join(',');
  const [byProject, setByProject] = useState({});

  useEffect(() => {
    const ids = key ? key.split(',') : [];
    setByProject((prev) => Object.fromEntries(ids.filter((id) => prev[id]).map((id) => [id, prev[id]])));
    const unsubs = ids.map((pid) =>
      onSnapshot(
        collection(db, 'projects', pid, 'tasks'),
        (snap) =>
          setByProject((prev) => ({
            ...prev,
            [pid]: snap.docs.map((d) => ({ id: d.id, projectId: pid, ...d.data({ serverTimestamps: 'estimate' }) })),
          })),
        () => setByProject((prev) => ({ ...prev, [pid]: [] })),
      ),
    );
    return () => unsubs.forEach((u) => u());
  }, [key]);

  return useMemo(() => {
    const ids = key ? key.split(',') : [];
    return { tasks: ids.flatMap((id) => byProject[id] || []), loading: ids.some((id) => !byProject[id]) };
  }, [byProject, key]);
}
