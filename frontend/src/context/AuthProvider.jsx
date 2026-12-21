import { useState, useEffect, useRef, useCallback } from 'react';
import { flushSync } from 'react-dom';
import toast from 'react-hot-toast';
import { api, setToken, clearToken, getAdminToken, setAdminToken, request } from '../lib/api';
import { AuthContext } from './AuthContext';

export default function AuthProvider({ children }) {
  const [session, setSession] = useState(null);
  const [adminUntil, setAdminUntil] = useState(0);
  const [suspended, setSuspended] = useState(false);
  const attempt = useRef(0);
  const adminAttempt = useRef(0);

  function reset() {
    attempt.current++;
    adminAttempt.current++;
    clearToken();
    setAdminUntil(0);
    setSession(null);
    toast.remove();
  }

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
        reset();
        setSuspended(true);
      });
    }
    function returning(event) {
      if (event.persisted) setSuspended(false);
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

  async function authenticate(pending) {
    const current = ++attempt.current;
    try {
      const { token, profile, expiresIn } = await pending;
      if (current !== attempt.current) throw new Error('Sign-in superseded.');
      setToken(token);
      setSession({ profile, expiresAt: Date.now() + expiresIn * 1000 });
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
    reset();
    revocation.catch(error => {
      if (error.name !== 'AbortError') toast.error('Signed out here. Server sign-out could not be confirmed.');
    });
  }

  const profile = session?.profile || null;
  return (
    <AuthContext.Provider value={{
      user: profile, profile, loading: false, logout, refreshProfile, clearSession: reset,
      adminActive: Boolean(adminUntil), unlockAdmin, lockAdmin,
      login: (email, password) => authenticate(api.auth.login({ email, password })),
      signup: (email, password, fullName, role) => authenticate(api.auth.signup({ email, password, fullName, role })),
    }}>
      {!suspended && children}
    </AuthContext.Provider>
  );
}
