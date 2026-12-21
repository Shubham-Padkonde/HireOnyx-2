import { useState, useEffect, useRef } from 'react';
import toast from 'react-hot-toast';
import { api, setToken, clearToken } from '../lib/api';
import { AuthContext } from './AuthContext';

export default function AuthProvider({ children }) {
  const [session, setSession] = useState(null);

  const attempt = useRef(0);
  function reset() {
    attempt.current++;
    clearToken();
    setSession(null);
    toast.remove();
  }

  useEffect(() => {
    if (!session) return;
    const expire = () => {
      reset();
      toast.error('Your session expired. Please sign in again.');
    };
    const timer = setTimeout(expire, session.expiresIn * 1000);
    window.addEventListener('hireonyx:expired', expire);
    return () => {
      clearTimeout(timer);
      window.removeEventListener('hireonyx:expired', expire);
    };
  }, [session]);

  async function authenticate(pending) {
    const current = ++attempt.current;
    try {
      const { token, profile, expiresIn } = await pending;
      if (current !== attempt.current) throw new Error('Sign-in superseded.');
      setToken(token);
      setSession({ profile, expiresIn });
      return { profile, user: profile };
    } catch (error) {
      return { error };
    }
  }

  function logout() {
    // Start revocation while the old credential is still available. Discard local
    // data immediately even on slow networks or if the API is unreachable.
    const revocation = api.auth.logout();
    reset();
    revocation.catch(error => {
      if (error.name !== 'AbortError') toast.error('Signed out here. Server sign-out could not be confirmed.');
    });
  }

  const profile = session?.profile || null;
  return (
    <AuthContext.Provider value={{
      user: profile, profile, loading: false, logout,
      login: (email, password) => authenticate(api.auth.login({ email, password })),
      signup: (email, password, fullName, role) => authenticate(api.auth.signup({ email, password, fullName, role })),
    }}>
      {children}
    </AuthContext.Provider>
  );
}
