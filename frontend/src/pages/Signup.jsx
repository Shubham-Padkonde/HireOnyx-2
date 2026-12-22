import { useEffect, useRef, useState } from 'react';
import { Link, useLocation, Navigate } from 'react-router-dom';
import { BriefcaseBusiness, UserRound } from 'lucide-react';
import { AuthLayout, PasswordField, PasswordHint } from '../components/auth/AuthFrame';
import { destination, verificationState } from '../lib/destination';
import { request } from '../lib/api';
import { useAuth } from '../context/AuthContext';

const roles = { seeker: 'Job Seeker', recruiter: 'Recruiter' };
const expiredMessage = 'This code has expired. Request a new one to finish creating your account.';

export default function Signup() {
  const { profile } = useAuth();
  const { state } = useLocation();
  // AuthProvider replaces the guest subtree on successful signup. Keep one
  // redirect here so that a remount cannot override the onboarding route.
  if (profile) {
    const previous = verificationState(state?.from);
    const next = profile.role === 'recruiter' ? '/recruiter/onboarding' : destination(profile, previous?.from);
    return <Navigate to={next} state={previous} replace />;
  }
  if (import.meta.env.VITE_STAGING_ACCESS === 'true') {
    return <Navigate to="/forgot-password" state={{ from: state?.from, setup: true }} replace />;
  }
  return <Registration from={state?.from} />;
}

function Registration({ from }) {
  const { signup } = useAuth();
  const previous = verificationState(from);
  const [role, setRole] = useState(from === '/post-job' ? 'recruiter' : previous ? 'seeker' : '');
  const [email, setEmail] = useState('');
  const [challenge, setChallenge] = useState(null);
  const [editing, setEditing] = useState(true);
  const [remaining, setRemaining] = useState(0);
  const [expired, setExpired] = useState(false);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [recovery, setRecovery] = useState(false);
  const codeField = useRef(null);
  const addressField = useRef(null);
  const address = email.trim().toLowerCase();
  const sameAddress = challenge?.email === address;
  const canResume = sameAddress && challenge.role === role && !expired;
  const loginState = from === '/post-job' ? { from } : previous;

  useEffect(() => {
    if (!challenge || recovery) return;
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((challenge.resendAt - Date.now()) / 1000));
      setRemaining(seconds);
      if (!seconds) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [challenge, recovery]);

  useEffect(() => {
    if (!challenge?.expiresAt || recovery) return;
    const expiry = setTimeout(() => {
      setExpired(true);
      setError('');
    }, Math.max(0, challenge.expiresAt - Date.now()));
    return () => clearTimeout(expiry);
  }, [challenge, recovery]);

  useEffect(() => {
    if (!challenge) return;
    if (editing) addressField.current?.focus();
    else codeField.current?.focus();
  }, [editing, challenge]);

  async function send(event) {
    event.preventDefault();
    if (!role || busy) return;
    setError('');
    setRecovery(false);
    if (editing && canResume) {
      setEditing(false);
      return;
    }
    if (sameAddress && remaining) return;
    setBusy('send');
    try {
      const result = await request('/api/auth/signup/request', {
        method: 'POST', auth: false, body: { email: address, role },
      });
      if (!result.challengeId || !(result.expires_in > 0) || !(result.resend_after > 0)) {
        throw Object.assign(new Error('Incomplete verification response.'), { outcomeUnknown: true });
      }
      const now = Date.now();
      setChallenge({
        email: address, role, challengeId: result.challengeId,
        expiresAt: now + result.expires_in * 1000, resendAt: now + result.resend_after * 1000,
      });
      setRemaining(result.resend_after);
      setExpired(false);
      setEditing(false);
    } catch (err) {
      // Delivery runs after the server replaces the old code.
      // A quota rejection rolls back the replacement.
      if (err.status === 503 || err.outcomeUnknown) {
        setChallenge({ email: address, role, resendAt: Date.now() + 60000 });
        setRemaining(60);
        setExpired(true);
        setError('We could not confirm delivery. Request a new code when the one-minute wait ends.');
      } else {
        setError(err.message);
      }
    } finally {
      setBusy('');
    }
  }

  async function create(event) {
    event.preventDefault();
    if (busy || recovery) return;
    if (!canResume || Date.now() >= challenge.expiresAt) {
      setExpired(true);
      return;
    }
    const fields = new FormData(event.currentTarget);
    const code = fields.get('code');
    const fullName = fields.get('fullName').trim();
    const password = fields.get('password');
    if (!/^[0-9]{8}$/.test(code)) return setError('Enter the eight digits from your latest email.');
    if (!fullName) return setError('Enter your full name.');
    if ([...password.trim()].length < 15 || new TextEncoder().encode(password).length > 72) {
      return setError('Use at least 15 characters excluding spaces at the start and end, and at most 72 UTF-8 bytes.');
    }
    setError('');
    setBusy('create');
    const result = await signup({ email: challenge.email, role: challenge.role, challengeId: challenge.challengeId, code, fullName, password });
    if (result.error) {
      const err = result.error;
      if (err.status === 409 || err.outcomeUnknown) {
        setRecovery(true);
        setExpired(true);
        setError(err.status === 409
          ? 'This email already has an account. Sign in or reset your password.'
          : 'We lost the connection while creating your account. Try signing in before starting again.');
      } else {
        setError(err.message || 'Could not create your account. Please try again.');
        codeField.current?.select();
      }
      setBusy('');
    }
  }

  function edit() {
    setEditing(true);
    setRecovery(false);
    setError('');
  }

  const wait = sameAddress && remaining > 0 && !canResume;
  return (
    <AuthLayout labelledBy="entry-heading" contentClassName="auth-signup">
      <header>
        <p className="auth-progress">
          <span aria-current={editing ? 'step' : undefined}>1. Account type</span>
          <span aria-current={!editing ? 'step' : undefined}>2. Verify email</span>
        </p>
        <h1 id="entry-heading" className="auth-title">{editing ? 'Create your account' : 'Finish your account'}</h1>
        {editing ? (
          <p className="auth-description">We’ll email you a code before you set a password.</p>
        ) : (
          <div className="auth-description">
            {!recovery && (expired
              ? <p>Send a new code to <strong>{challenge.email}</strong> to continue.</p>
              : <p role="status">Check your inbox at <strong>{challenge.email}</strong> for the latest eight-digit code.</p>)}
            <div className="auth-line">
              <span className="auth-muted">{roles[role]}</span>
              <button type="button" className="auth-inline" disabled={!!busy} onClick={edit}>Change email or account type</button>
            </div>
          </div>
        )}
      </header>
      {editing ? (
        <form key="address" method="post" onSubmit={send} className="auth-form" aria-busy={!!busy}>
          <fieldset className="auth-roles" disabled={!!busy} aria-describedby="role-guide">
            <legend>Account type</legend>
            <div>
              {Object.entries(roles).map(([value, label]) => (
                <button key={value} type="button" aria-pressed={role === value} onClick={() => { setRole(value); setError(''); }}>
                  {value === 'recruiter' ? <BriefcaseBusiness aria-hidden="true" size={17} /> : <UserRound aria-hidden="true" size={17} />}
                  {label}
                </button>
              ))}
            </div>
            <p className="auth-hint" id="role-guide" aria-live="polite">
              {role === 'recruiter'
                ? 'Use your work email. An administrator reviews your company and each job before it appears in search.'
                : role === 'seeker'
                  ? 'Apply with a PDF Resume and track each application in your dashboard.'
                  : 'Choose whether you want to apply for jobs or hire for a company.'}
            </p>
          </fieldset>
          <div className="auth-field">
            <label htmlFor="email">Email address</label>
            <input id="email" type="email" autoComplete="username" ref={addressField} maxLength={254} value={email}
              onChange={e => { setEmail(e.target.value); setError(''); }} placeholder={role === 'recruiter' ? 'you@company.com' : 'you@example.com'}
              required readOnly={!!busy} className="auth-input" />
          </div>
          {error && <p role="alert" className="auth-error">{error}</p>}
          <button type="submit" disabled={!!busy || !role || wait} className="auth-primary">
            {busy ? 'Sending…' : canResume ? 'Continue with current code' : 'Send verification code'}
            {wait && ` (${remaining}s)`}
          </button>
        </form>
      ) : recovery ? (
        <div className="auth-form">
          <p role="alert" className="auth-error">{error}</p>
          <Link className="auth-primary" state={loginState} to="/login">Sign in</Link>
          <Link className="auth-secondary" state={loginState} to="/forgot-password">Reset password</Link>
        </div>
      ) : (
        <form key="details" method="post" onSubmit={create} className="auth-form" aria-busy={!!busy}>
          <input hidden type="text" readOnly autoComplete="username" value={challenge.email} />
          <div className="auth-field">
            <div className="auth-line">
              <label htmlFor="registration-code">Verification code</label>
              <button className="auth-inline" type="button" disabled={!!busy || remaining > 0} onClick={send}>
                {busy === 'send' ? 'Sending…' : 'Resend code'}{remaining > 0 && ` (${remaining}s)`}
              </button>
            </div>
            <input key={challenge.challengeId} id="registration-code" name="code" ref={codeField} inputMode="numeric"
              autoComplete="one-time-code" disabled={expired} required maxLength={8} pattern="[0-9]{8}" placeholder="8 digits" readOnly={!!busy}
              aria-describedby="registration-code-hint" className="auth-input auth-code" />
            <p id="registration-code-hint" className="auth-hint">Codes expire in ten minutes. Never share your code.</p>
          </div>
          <div className="auth-field">
            <label htmlFor="name">Full name</label>
            <input id="name" name="fullName" type="text" maxLength={100} autoComplete="name" readOnly={!!busy}
              placeholder="Asha Patel" required className="auth-input" />
          </div>
          <PasswordField label="Password" id="password" name="password" autoComplete="new-password" readOnly={!!busy}
            minLength={15} aria-describedby="password-hint" hint={<PasswordHint id="password-hint" />} />
          {(error || expired) && <p role="alert" className="auth-error">{error || expiredMessage}</p>}
          <button type="submit" disabled={!!busy || expired} className="auth-primary">
            {busy === 'create' ? 'Creating account…' : 'Create Account'}
          </button>
        </form>
      )}
      <div className="auth-line auth-alternative">
        {!recovery && <p>Already have an account? <Link state={loginState} to="/login" className="auth-link">Sign in</Link></p>}
        <Link to="/privacy" target="_blank" rel="noopener noreferrer" className="auth-link">
          How we use your data<span className="sr-only"> (opens in a new tab)</span>
        </Link>
      </div>
    </AuthLayout>
  );
}
