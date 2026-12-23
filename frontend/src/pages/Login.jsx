import AuthFrame, { PasswordField } from '../components/auth/AuthFrame';
import { useState } from 'react';
import { Link, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { useAuthRequest } from '../lib/useAuthRequest';
import { destination, verificationState } from '../lib/destination';
import { useAuth } from '../context/AuthContext';

export default function Login() {
  const { login, profile, restoreFailed } = useAuth();
  const beginRequest = useAuthRequest();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  const staging = import.meta.env.VITE_STAGING_ACCESS === 'true';
  const nextPath = account => destination(account, state?.from ?? (staging && account.is_reviewer ? '/admin' : undefined));

  if (profile) return <Navigate to={nextPath(profile)} state={verificationState(state?.from)} replace />;

  async function handleSubmit(e) {
    e.preventDefault();
    if (loading) return;
    setError(''); setLoading(true);
    const signal = beginRequest();
    const res = await login(email, password, signal);
    if (signal.aborted) return;
    if (res.error) {
      setLoading(false);
      const message = res.error.message || 'Invalid credentials.';
      setError(res.error.status === 401
        ? message + ' After repeated attempts, wait up to five minutes or reset your password.'
        : message);
      return;
    }
    navigate(nextPath(res.profile), { replace: true, state: verificationState(state?.from) });
  }

  const admin = state?.from?.startsWith?.('/admin');
  return (
    <AuthFrame
      title={admin ? 'Admin sign-in' : 'Welcome back'}
      description={staging
        ? (admin ? 'Use your Resend account email and your HireOnyx admin password.' : 'Use the sign-in address assigned to the role you want to test.')
        : (admin ? 'Sign in with your reviewer account to continue.' : 'Sign in to your HireOnyx account.')}>
      <form method="post" onSubmit={handleSubmit} className="auth-form">
        {restoreFailed && <p role="status" className="auth-muted">
          We couldn’t restore this session. Sign in again. If this happens on every refresh, check that your browser allows cookies for HireOnyx.
        </p>}
        <div className="auth-field">
          <label htmlFor="email">Email address</label>
          <input id="email" type="email" autoComplete="username" maxLength={254} value={email} readOnly={loading}
            onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required className="auth-input" />
        </div>
        <PasswordField id="password" label="Password" autoComplete="current-password"
          value={password} readOnly={loading} onChange={e => setPassword(e.target.value)}
          action={<Link to="/forgot-password" state={{ from: state?.from }} className="auth-inline">Forgot password?</Link>} />
        {error && <p role="alert" className="auth-error">{error}</p>}
        <button type="submit" className="auth-primary" disabled={loading}>
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="auth-alternative">
        {staging ? (
          <>First visit? <Link state={{ from: state?.from, setup: true }} to="/forgot-password" className="auth-link">Set up password</Link></>
        ) : (
          <>New to HireOnyx? <Link state={state} to="/signup" className="auth-link">Create an account</Link></>
        )}
      </p>
      <p className="auth-fineprint">Your session lasts up to one hour. You can refresh this tab without signing in again if cookies are enabled. Unsaved drafts will be lost.</p>
    </AuthFrame>
  );
}
