import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  GithubAuthProvider,
  getRedirectResult,
  onIdTokenChanged,
  signInWithCustomToken,
  signInWithPopup,
  signInWithRedirect,
  signOut,
} from 'firebase/auth';
import { doc, onSnapshot, serverTimestamp, updateDoc } from 'firebase/firestore';
import { auth, callables, db } from '../firebase';
import { errorMessage } from '../lib/errors';

const AuthContext = createContext(null);

const isStandalone = () =>
  window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;

// The Windows desktop app (Electron) can lose the link between the sign-in popup and the
// main window, so it signs in with a redirect in the main window instead.
const isDesktopApp = () => /\bElectron\//.test(window.navigator.userAgent);

const shouldSignInWithRedirect = () => isStandalone() || isDesktopApp();

function makeProvider() {
  const provider = new GithubAuthProvider();
  provider.addScope('read:org');
  provider.addScope('read:user');
  provider.setCustomParameters({ allow_signup: 'false' });
  return provider;
}

export function AuthProvider({ children }) {
  const [state, setState] = useState({ status: 'loading', user: null, profile: null });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  // While true, token changes are ignored (initial redirect check or a sign-in being verified).
  const holding = useRef(true);
  const profileUnsub = useRef(null);
  const currentUid = useRef(null);

  const stopProfile = () => {
    profileUnsub.current?.();
    profileUnsub.current = null;
  };

  const handleUser = useCallback(async (fbUser) => {
    stopProfile();
    currentUid.current = null;
    if (!fbUser) {
      setState({ status: 'signedOut', user: null, profile: null });
      return;
    }
    const token = await fbUser.getIdTokenResult();
    if (token.claims.member !== true) {
      await signOut(auth);
      return;
    }
    currentUid.current = fbUser.uid;
    profileUnsub.current = onSnapshot(
      doc(db, 'users', fbUser.uid),
      async (snap) => {
        if (!snap.exists() || snap.data().removed) {
          stopProfile();
          setError(snap.exists() ? 'Your access to the organization has been removed.' : 'Your profile was not found.');
          await signOut(auth);
          return;
        }
        setState({ status: 'ready', user: fbUser, profile: { id: snap.id, ...snap.data({ serverTimestamps: 'estimate' }) } });
      },
      async (err) => {
        stopProfile();
        setError(errorMessage(err));
        await signOut(auth);
      },
    );
  }, []);

  const completeSignIn = useCallback(
    async (result) => {
      holding.current = true;
      setBusy(true);
      try {
        const accessToken = GithubAuthProvider.credentialFromResult(result)?.accessToken;
        if (!accessToken) throw new Error('GitHub did not return an access token. Please try again.');
        await callables.verifyMembership({ accessToken });
        await result.user.getIdToken(true);
        setError(null);
        holding.current = false;
        await handleUser(auth.currentUser);
      } catch (err) {
        setError(errorMessage(err));
        holding.current = false;
        await signOut(auth);
      } finally {
        setBusy(false);
      }
    },
    [handleUser],
  );

  // Local development only: the emulators can't talk to GitHub, so expose a way to sign in
  // with a custom token minted by the seed script (it carries the `member` claim).
  useEffect(() => {
    if (import.meta.env.VITE_USE_EMULATORS !== 'true') return undefined;
    window.__apfDevSignIn = (customToken) => signInWithCustomToken(auth, customToken);
    return () => delete window.__apfDevSignIn;
  }, []);

  useEffect(() => {
    const unsub = onIdTokenChanged(auth, (fbUser) => {
      if (holding.current) return;
      if (fbUser && fbUser.uid === currentUid.current && profileUnsub.current) return;
      handleUser(fbUser);
    });
    let cancelled = false;
    getRedirectResult(auth)
      .then((result) => {
        if (cancelled) return;
        if (result) return completeSignIn(result);
        holding.current = false;
        return handleUser(auth.currentUser);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(errorMessage(err));
        holding.current = false;
        handleUser(auth.currentUser);
      });
    return () => {
      cancelled = true;
      unsub();
      stopProfile();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signIn = useCallback(async () => {
    setError(null);
    const provider = makeProvider();
    if (shouldSignInWithRedirect()) {
      setBusy(true);
      await signInWithRedirect(auth, provider);
      return;
    }
    try {
      holding.current = true;
      setBusy(true);
      const result = await signInWithPopup(auth, provider);
      await completeSignIn(result);
    } catch (err) {
      holding.current = false;
      setBusy(false);
      if (err?.code === 'auth/popup-blocked') {
        await signInWithRedirect(auth, provider);
        return;
      }
      if (err?.code !== 'auth/popup-closed-by-user' && err?.code !== 'auth/cancelled-popup-request') {
        setError(errorMessage(err));
      }
    }
  }, [completeSignIn]);

  const signOutUser = useCallback(async () => {
    const uid = auth.currentUser?.uid;
    if (uid) await updateDoc(doc(db, 'users', uid), { online: false, lastActive: serverTimestamp() }).catch(() => {});
    stopProfile();
    await signOut(auth);
  }, []);

  const value = useMemo(
    () => ({ ...state, error, busy, signIn, signOut: signOutUser, clearError: () => setError(null) }),
    [state, error, busy, signIn, signOutUser],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
