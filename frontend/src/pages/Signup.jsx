import AuthFrame, { PasswordField, PasswordHint } from '../components/auth/AuthFrame';
import { useState } from 'react';
import { Link, useNavigate, useLocation, Navigate } from 'react-router-dom';
import { destination, verificationState } from '../lib/destination';
import { useAuth } from '../context/AuthContext';

export default function Signup() {
  const { signup, profile } = useAuth();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState(state?.from === '/post-job' ? 'recruiter' : '');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (profile) return <Navigate to={destination(profile, state?.from)} state={verificationState(state?.from)} replace />;

  if (import.meta.env.VITE_STAGING_ACCESS === 'true') {
    return <Navigate to="/forgot-password" state={{ from: state?.from, setup: true }} replace />;
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (!role) { setError('Please select your role.'); return; }
    setError(''); setLoading(true);
    const res = await signup(email, password, fullName, role);
    if (res.error) { setLoading(false); setError(res.error.message || 'Signup failed.'); return; }
    setLoading(false);
    navigate(destination(res.profile, state?.from), { replace: true, state: verificationState(state?.from) });
  }

  return (
    <AuthFrame title="Create your account" description={<>
      Use an email you can verify and a password unique to HireOnyx.{' '}
      <Link to="/privacy" className="auth-link">How we use your data</Link>
    </>}>
      <form method="post" onSubmit={handleSubmit} className="auth-form">
        <fieldset className="auth-roles" aria-describedby="role-guide">
          <legend>Account type</legend>
          <div>
            {[['seeker', 'Job Seeker'], ['recruiter', 'Recruiter']].map(([value, label]) => (
              <button key={value} type="button" aria-pressed={role === value} onClick={() => setRole(value)}>
                {label}
              </button>
            ))}
          </div>
          <p className="auth-hint" id="role-guide" aria-live="polite">
            {role === 'recruiter'
              ? 'Verify your work email and get approval for each company before submitting jobs.'
              : role === 'seeker'
                ? 'Verify your email before applying or reporting a job.'
                : 'Choose whether you want to apply for jobs or hire for a company.'}
          </p>
        </fieldset>
        <div className="auth-field">
          <label htmlFor="name">Full name</label>
          <input id="name" type="text" maxLength={100} autoComplete="name" value={fullName}
            onChange={e => setFullName(e.target.value)} placeholder="Asha Patel" required className="auth-input" />
        </div>
        <div className="auth-field">
          <label htmlFor="email">Email address</label>
          <input id="email" type="email" autoComplete="username" maxLength={254} value={email}
            onChange={e => setEmail(e.target.value)} placeholder={role === 'recruiter' ? 'you@company.com' : 'you@example.com'}
            required className="auth-input" />
        </div>
        <PasswordField label="Password" id="password" autoComplete="new-password"
          value={password} onChange={e => setPassword(e.target.value)} minLength={15} aria-describedby="password-hint"
          hint={<PasswordHint id="password-hint" />} />
        {error && <p role="alert" className="auth-error">{error}</p>}
        <button type="submit" disabled={loading || !role} className="auth-primary">
          {loading ? 'Creating account…' : 'Create Account'}
        </button>
      </form>
      <p className="auth-alternative">
        Already have an account? <Link state={state} to="/login" className="auth-link">Sign in</Link>
      </p>
    </AuthFrame>
  );
}
