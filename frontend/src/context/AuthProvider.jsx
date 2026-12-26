import { useState, useEffect, useLayoutEffect, useRef, useCallback } from 'react';
import { flushSync } from 'react-dom';
import toast from 'react-hot-toast';
import { api, setToken, clearToken, getAdminToken, setAdminToken, request } from '../lib/api';
import { newTabHandle, rememberTab, tabHandle } from '../lib/sessionTab';
import AuthFrame from '../components/auth/AuthFrame';
import { createSavedWrites } from '../components/jobs/savedWrites';
import { AuthContext } from './AuthContext';

function sessionFrom({ profile, token, expiresIn }) {
  if (!profile?.id || typeof token !== 'string' || !token ||
      !Number.isInteger(expiresIn) || expiresIn < 1 || expiresIn > 3600) {
    throw new Error('Could not verify your session.');
  }
  setToken(token);
  return { profile, savedWrites: createSavedWrites(), expiresAt: Date.now() + expiresIn * 1000 };
}

export default function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [restoring, setRestoring] = useState(tabHandle);
  const [retry, setRetry] = useState(false);
  const [restoreFailed, setRestoreFailed] = useState(false);
  const signOutChannel = useRef(null);
  const [adminUntil, setAdminUntil] = useState(0);
  const [suspended, setSuspended] = useState(false);
  const attempt = useRef(0);
  const adminAttempt = useRef(0);

  function reset(forget = true) {
    attempt.current++;
    adminAttempt.current++;
    if (forget) rememberTab(null);
    setRestoring(null);
    setRetry(false);
    clearToken();
    setAdminUntil(0);
    setSession(null);
    toast.remove();
  }

  // Decide who is signed in before mounting the router's redirects or any
  // private view. A timeout must not silently turn a signed-in user into a guest.
  useEffect(() => {
    if (!restoring || retry || suspended) return;
    const controller = new AbortController();
    const current = ++attempt.current;
    async function resume() {
      try {
        const data = await api.auth.resume(restoring, controller.signal);
        if (controller.signal.aborted || current !== attempt.current) return;
        if (tabHandle() !== restoring) {
          setRestoring(tabHandle());
          return;
        }
        setSession(sessionFrom(data));
        setRestoring(null);
      } catch (error) {
        if (controller.signal.aborted || current !== attempt.current) return;
        if (error.status === 401 || error.status === 403) {
          reset();
          setRestoreFailed(true);
        } else setRetry(true);
      }
    }
    // Strict Mode immediately cleans up its first mount. Do not send twice.
    queueMicrotask(() => { if (!controller.signal.aborted) void resume(); });
    return () => controller.abort();
  }, [restoring, retry, suspended]);

  const lockAdmin = useCallback(() => {
    adminAttempt.current++;
    if (!getAdminToken()) return;
    // Clear local access synchronously, even if revocation can't reach the API.
    const revoke = request('/api/admin/lock', { method: 'POST', timeout: 5000 });
    setAdminToken(null);
    setAdminUntil(0);
    revoke.catch(error => {
      if (error.status !== 403 && error.name !== 'AbortError') {
        toast.error('Locked on this device. Server lock could not be confirmed.');
      }
    });
  }, []);

  async function unlockAdmin(code) {
    const current = ++adminAttempt.current;
    try {
      const { adminToken, expiresIn } = await request('/api/admin/unlock', { method: 'POST', body: { code } });
      if (current !== adminAttempt.current) throw new Error('Admin sign-in cancelled.');
      setAdminToken(adminToken);
      setAdminUntil(Date.now() + expiresIn * 1000);
      return { success: true };
    } catch (error) { return { error }; }
  }

  useEffect(() => {
    if (!adminUntil) return;
    const remaining = adminUntil - Date.now();
    const timer = setTimeout(lockAdmin, Math.max(0, remaining));
    const onExpired = () => {
      setAdminToken(null);
      setAdminUntil(0);
    };
    const recheck = () => { if (Date.now() >= adminUntil) lockAdmin(); };
    document.addEventListener('visibilitychange', recheck);
    window.addEventListener('pageshow', recheck);
    window.addEventListener('hireonyx:admin-expired', onExpired);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', recheck);
      window.removeEventListener('pageshow', recheck);
      window.removeEventListener('hireonyx:admin-expired', onExpired);
    };
  }, [adminUntil, lockAdmin]);

  useEffect(() => {
    function leaving(event) {
      lockAdmin();
      if (!event.persisted) return;
      // A browser can freeze the entire document, including open dialogs,
      // draft PDFs and credentials. Clear the view before it takes a snapshot.
      flushSync(() => {
        reset(false);
        setSuspended(true);
      });
    }
    function returning(event) {
      if (event.persisted) {
        setRestoring(tabHandle());
        setSuspended(false);
      }
    }
    window.addEventListener('pagehide', leaving);
    window.addEventListener('pageshow', returning);
    return () => {
      window.removeEventListener('pagehide', leaving);
      window.removeEventListener('pageshow', returning);
    };
  }, [lockAdmin]);

  useEffect(() => {
    if (!session) return;
    const expire = () => {
      reset();
      toast.error('Your session expired. Please sign in again.');
    };
    const timer = setTimeout(expire, Math.max(0, session.expiresAt - Date.now()));
    const recheck = () => { if (Date.now() >= session.expiresAt) expire(); };
    window.addEventListener('hireonyx:expired', expire);
    window.addEventListener('pageshow', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('hireonyx:expired', expire);
      window.removeEventListener('pageshow', recheck);
      document.removeEventListener('visibilitychange', recheck);
    };
  }, [session]);

  // Only a sign-out signal travels between open tabs for this account. The
  // server's session version remains authoritative across browsers/devices.
  const accountId = session?.profile.id;
  // Subscribe before the first interactive paint. A quick sign-out must be
  // deliverable as soon as its button is visible, including after re-login.
  useLayoutEffect(() => {
    if (!accountId || !window.BroadcastChannel) return;
    let channel;
    try {
      channel = new window.BroadcastChannel('hireonyx:signout:' + accountId);
    } catch {
      return; // Storage policies may disable cross-tab messaging.
    }
    signOutChannel.current = channel;
    channel.onmessage = event => {
      if (event.data === 'signed-out' && channel === signOutChannel.current) reset();
    };
    return () => {
      signOutChannel.current = null;
      channel.close();
    };
  }, [accountId]);

  function clearAccount() {
    try {
      signOutChannel.current?.postMessage('signed-out');
    } catch {
      // Local sign-out must work even if other tabs cannot be notified.
    }
    reset();
  }

  async function authenticate(send, details, signal) {
    const current = ++attempt.current;
    try {
      const handle = window.isSecureContext ? newTabHandle() : null;
      const data = await send(details, handle, signal);
      // Requests can finish even after cancellation. Check before publishing
      // any credential to the shared API client or retaining a tab selector.
      signal?.throwIfAborted();
      if (current !== attempt.current) throw new Error('Sign-in superseded.');
      const signedIn = sessionFrom(data);
      setRestoreFailed(false);
      const stored = rememberTab(data.sessionRestorable ? handle : null);
      if (handle && (!stored || data.sessionRestorable === false)) {
        toast('Signed in for this page only. Refreshing will require another sign-in.');
      }
      setSession(signedIn);
      const { profile } = signedIn;
      return { profile, user: profile };
    } catch (error) {
      return { error };
    }
  }

  async function refreshProfile() {
    const { profile } = await api.auth.me();
    setSession(previous => previous?.profile.id === profile.id ? { ...previous, profile } : previous);
    return profile;
  }

  function logout() {
    const revocation = api.auth.logout();
    clearAccount();
    revocation.catch(error => {
      if (error.name !== 'AbortError') toast.error('Signed out here. Server sign-out could not be confirmed.');
    });
  }

  if (suspended) return null;
  if (restoring) {
    if (!retry) return <main className="min-h-[70dvh] grid place-items-center" aria-busy="true">
      <p role="status">Checking your session… This can take a minute after a break.</p>
    </main>;
    return <main>
      <AuthFrame title="Couldn’t check your session" description="Check your connection and try again. You can also forget this tab’s sign-in and continue.">
        <div className="auth-form">
          <button type="button" className="auth-primary" onClick={() => setRetry(false)}>Try again</button>
          <button type="button" className="auth-link" onClick={() => reset()}>Forget sign-in on this tab</button>
        </div>
      </AuthFrame>
    </main>;
  }
  const profile = session?.profile || null;
  return (
    <AuthContext.Provider value={{
      user: profile, profile, savedWrites: session?.savedWrites, loading: false, logout, refreshProfile, clearSession: clearAccount, restoreFailed,
      adminActive: Boolean(adminUntil), unlockAdmin, lockAdmin,
      login: (email, password, signal) => authenticate(api.auth.login, { email, password }, signal),
      signup: (details, signal) => authenticate(api.auth.signup, details, signal),
    }}>
      {children}
    </AuthContext.Provider>
  );
}
