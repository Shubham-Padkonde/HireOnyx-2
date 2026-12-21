import AuthFrame, { PasswordField } from '../components/auth/AuthFrame';
import { useState } from 'react';
import { Link, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { destination, verificationState } from '../lib/destination';
import { useAuth } from '../context/AuthContext';

export default function Login() {
  const { login, profile } = useAuth();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (profile) return <Navigate to={destination(profile, state?.from)} state={verificationState(state?.from)} replace />;

  async function handleSubmit(e) {
    e.preventDefault();
    setError(''); setLoading(true);
    const res = await login(email, password);
    setLoading(false);
    if (res.error) { setError(res.error.message || 'Invalid credentials.'); return; }
    navigate(destination(res.profile, state?.from), { replace: true, state: verificationState(state?.from) });
  }

  const admin = state?.from?.startsWith?.('/admin');
  return (
    <AuthFrame
      title={admin ? 'Admin sign-in' : 'Welcome back'}
      description={admin ? 'Sign in with your reviewer account to continue.' : 'Sign in to your HireOnyx account.'}>
      <form method="post" onSubmit={handleSubmit} className="auth-form">
        <div className="auth-field">
          <label htmlFor="email">Email address</label>
          <input id="email" type="email" autoComplete="username" maxLength={254} value={email}
            onChange={e => setEmail(e.target.value)} placeholder="you@example.com" required className="auth-input" />
        </div>
        <PasswordField id="password" label="Password" autoComplete="current-password"
          value={password} onChange={e => setPassword(e.target.value)}
          action={<Link to="/forgot-password" state={{ from: state?.from }} className="auth-inline">Forgot password?</Link>} />
        {error && <p role="alert" className="auth-error">{error}</p>}
        <button type="submit" className="auth-primary" disabled={loading}>
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
      </form>
      <p className="auth-alternative">
        New to HireOnyx? <Link state={state} to="/signup" className="auth-link">Create an account</Link>
      </p>
      <p className="auth-fineprint">This demo signs you out on refresh or after one hour.</p>
    </AuthFrame>
  );
}
