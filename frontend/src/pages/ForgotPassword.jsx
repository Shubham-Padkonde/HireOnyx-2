import { useResendTimer } from '../lib/useResendTimer';
import { useAuthRequest } from '../lib/useAuthRequest';
import { AuthLayout, PasswordField, PasswordHint } from '../components/auth/AuthFrame';
import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { request } from '../lib/api';

const titles = { request: 'Forgot password?', reset: 'Reset your password', complete: 'Password reset complete' };

const setupTitles = { request: 'Set up password', reset: 'Choose your password', complete: 'Password set' };
const mailbox = value => value.trim().toLowerCase();

export default function ForgotPassword() {
  const { profile } = useAuth();
  const beginRequest = useAuthRequest();
  const { state } = useLocation();
  const staging = import.meta.env.VITE_STAGING_ACCESS === 'true';
  const setup = staging && state?.setup === true;
  const [step, setStep] = useState('request');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [remaining, startCooldown] = useResendTimer();
  const deadlines = useRef(new Map());
  const heading = useRef(null);
  const codeInput = useRef(null);

  useEffect(() => { heading.current?.focus(); }, [step]);

  if (profile) return <Navigate to="/account" replace />;

  // The server deliberately gives the same reply when it skips a repeat
  // delivery. Keep each address's deadline only while this form is open.
  function rememberRequest() {
    const now = Date.now();
    for (const [address, end] of deadlines.current) {
      if (end <= now) deadlines.current.delete(address);
    }
    deadlines.current.set(mailbox(email), now + 60_000);
    startCooldown(60);
  }

  function changeAddress(value) {
    setEmail(value);
    setError('');
    if (mailbox(value) === mailbox(email)) return;
    const end = deadlines.current.get(mailbox(value)) ?? 0;
    startCooldown(Math.max(0, Math.ceil((end - Date.now()) / 1000)));
  }

  async function sendCode() {
    if (busy || remaining) return;
    setError('');
    setBusy('send');
    const signal = beginRequest();
    try {
      await request('/api/auth/forgot-password', {
        method: 'POST', auth: false, signal, body: { email: email.trim() },
      });
      if (signal.aborted) return;
      rememberRequest();
      if (codeInput.current) codeInput.current.value = '';
      setStep('reset');
    } catch (err) {
      if (signal.aborted) return;
      if (err.outcomeUnknown) {
        rememberRequest();
        setStep('reset');
        setError('We couldn’t confirm delivery. Check your inbox for a new code before requesting another.');
        return;
      }
      setError(err.message || 'Unable to request a reset code. Please try again.');
    } finally {
      if (!signal.aborted) setBusy('');
    }
  }

  function begin(event) {
    event.preventDefault();
    if (busy) return;
    if (event.nativeEvent.submitter?.value === 'existing') {
      setError('');
      setStep('reset');
    } else {
      sendCode();
    }
  }

  async function reset(event) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const code = data.get('code');
    const newPassword = data.get('newPassword');
    if (!/^[0-9]{8}$/.test(code)) return setError('Enter an eight-digit reset code.');
    if (!newPassword.trim() || newPassword.includes('\0') || /[\uD800-\uDFFF]/u.test(newPassword) ||
        [...newPassword].length < 15 || new TextEncoder().encode(newPassword).length > 72) {
      return setError('Use a nonblank password with at least 15 characters and at most 72 UTF-8 bytes.');
    }
    if (data.get('confirmation') !== newPassword) return setError('The new passwords do not match.');

    setError('');
    setBusy('reset');
    const signal = beginRequest();
    try {
      await request('/api/auth/reset-password', {
        method: 'POST', auth: false, signal, body: { email: email.trim(), code, newPassword },
      });
      if (signal.aborted) return;
      setEmail('');
      deadlines.current.clear();
      startCooldown(0);
      setStep('complete');
    } catch (err) {
      if (signal.aborted) return;
      if (err.outcomeUnknown) {
        setError('We couldn’t confirm the password change. Try signing in with your new password before requesting another code.');
        return;
      }
      setError(err.message || 'Unable to reset your password. Please try again.');
      codeInput.current?.select();
    } finally {
      if (!signal.aborted) setBusy('');
    }
  }

  function editEmail() {
    setStep('request');
    setError('');
  }

  return (
    <AuthLayout labelledBy="reset-heading" contentClassName="auth-recovery">
      <h1 id="reset-heading" ref={heading} tabIndex={-1} className="auth-title">{(setup ? setupTitles : titles)[step]}</h1>
      {step === 'request' && (
        <form method="post" onSubmit={begin} className="auth-form">
          <p className="auth-muted">
            {staging
              ? 'Enter the sign-in address for your invited account. Codes for all three roles go to the tester’s Resend inbox.'
              : 'Enter the email address you used to sign up for HireOnyx.'}
          </p>
          <label className="auth-field">
            Email address
            <input required type="email" autoComplete="username" maxLength={254} className="auth-input"
              placeholder="you@example.com" readOnly={!!busy} value={email} onChange={e => changeAddress(e.target.value)} />
          </label>
          <button type="submit" disabled={!!busy || remaining > 0} className="auth-primary">
            {busy ? 'Requesting…' : setup ? 'Send setup code' : 'Send reset code'}{remaining > 0 && ` (${remaining}s)`}
          </button>
          <button type="submit" value="existing" disabled={!!busy} className="auth-secondary">I already have a code</button>
        </form>
      )}
      {step === 'reset' && (
        <form method="post" onSubmit={reset} className="auth-form">
          <div>
            <p className="auth-muted">
              {staging
                ? <>Check the tester’s Resend inbox for the latest eight-digit reset code for <strong>{email.trim()}</strong>.</>
                : <>If an eligible account uses <strong>{email.trim()}</strong>, check its inbox for the latest eight-digit code.</>}{' '}
              Each code expires in ten minutes and allows five attempts.
            </p>
            <button type="button" className="auth-link" onClick={editEmail} disabled={!!busy}>Change email address</button>
          </div>
          <input hidden type="text" autoComplete="username" value={email.trim()} readOnly />
          <div className="auth-field">
            <div className="auth-line">
              <label htmlFor="reset-code">Reset code</label>
              <button type="button" disabled={!!busy || remaining > 0} className="auth-inline" onClick={sendCode}>
                {busy === 'send' ? 'Requesting…' : 'Resend code'}{remaining > 0 && ` (${remaining}s)`}
              </button>
            </div>
            <input required id="reset-code" name="code" ref={codeInput} type="text" inputMode="numeric" autoComplete="one-time-code"
              pattern="[0-9]{8}" maxLength={8} placeholder="8 digits" className="auth-input auth-code"
              aria-describedby="resend-limit" readOnly={!!busy} />
            <p id="resend-limit" className="auth-hint">Up to five requests per hour. A new code replaces the previous one.</p>
          </div>
          <PasswordField label="New password" id="new-password" name="newPassword" autoComplete="new-password"
            aria-describedby="reset-rules" readOnly={!!busy}
            hint={<PasswordHint id="reset-rules" />} />
          <PasswordField label="Confirm new password" id="confirm-password" name="confirmation" autoComplete="new-password" readOnly={!!busy} />
          <button type="submit" disabled={!!busy} className="auth-primary">{busy === 'reset' ? 'Resetting…' : setup ? 'Set password' : 'Reset password'}</button>
        </form>
      )}
      {step === 'complete' && (
        <p role="status" className="auth-muted">
          {setup ? 'Sign in with the same address and your new password to finish verification.' : 'You’re signed out on every device. Sign in with your new password.'}
        </p>
      )}
      {error && <p role="alert" className="auth-error">{error}</p>}
      <Link to="/login" state={{ from: state?.from }} className={step === 'complete' ? 'auth-primary' : 'auth-link'}>
        {step === 'complete' ? 'Sign in' : 'Back to sign in'}
      </Link>
    </AuthLayout>
  );
}
