import { useEffect } from 'react';
import { doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { db } from '../firebase';

/** Keeps users/{uid}.online + lastActive fresh while the app is visible. */
export function usePresence(uid) {
  useEffect(() => {
    if (!uid) return undefined;
    const ref = doc(db, 'users', uid);
    const ping = (online) => updateDoc(ref, { online, lastActive: serverTimestamp() }).catch(() => {});
    const visible = () => document.visibilityState === 'visible';

    ping(visible());
    const id = setInterval(() => visible() && ping(true), 60_000);
    const onVisibility = () => ping(visible());
    const onHide = () => ping(false);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onHide);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onHide);
    };
  }, [uid]);
}
