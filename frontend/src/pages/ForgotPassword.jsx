import { useEffect, useRef, useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { request } from '../lib/api';

const field = 'block w-full mt-1 min-h-11 px-3 bg-surface-container-low border border-border-default rounded-lg text-body-base text-text-primary focus:ring-2 focus:ring-primary';
const primary = 'w-full min-h-11 px-4 py-2 font-semibold bg-primary-container text-white rounded-lg hover:opacity-90 disabled:opacity-50';
const action = 'text-primary font-semibold hover:underline disabled:opacity-60';
const titles = { request: 'Forgot password?', reset: 'Reset your password', complete: 'Password reset complete' };

export default function ForgotPassword() {
  const { profile } = useAuth();
  const { state } = useLocation();
  const [step, setStep] = useState('request');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [remaining, setRemaining] = useState(0);
  const [resendAt, setResendAt] = useState(0);
  const heading = useRef(null);
  const codeInput = useRef(null);

  useEffect(() => { heading.current?.focus(); }, [step]);

  useEffect(() => {
    if (!resendAt || step !== 'reset') return;
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setRemaining(seconds);
      if (!seconds) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendAt, step]);

  if (profile) return <Navigate to="/account" replace />;

  async function sendCode() {
    if (busy || remaining) return;
    setError('');
    setBusy('send');
    try {
      await request('/api/auth/forgot-password', { method: 'POST', auth: false, body: { email: email.trim() } });
      setResendAt(Date.now() + 60000);
      setRemaining(60);
      if (codeInput.current) codeInput.current.value = '';
      setStep('reset');
    } catch (err) {
      setError(err.message || 'Unable to request a reset code. Please try again.');
    } finally {
      setBusy('');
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
    try {
      await request('/api/auth/reset-password', {
        method: 'POST', auth: false, body: { email: email.trim(), code, newPassword },
      });
      setEmail('');
      setStep('complete');
    } catch (err) {
      setError(err.message || 'Unable to reset your password. Please try again.');
      codeInput.current?.select();
    } finally {
      setBusy('');
    }
  }

  function editEmail() {
    setStep('request');
    setError('');
    setResendAt(0);
    setRemaining(0);
  }

  return (
    <section aria-labelledby="reset-heading" className="max-w-md mx-auto px-4 py-10 text-text-primary">
      <div className="bg-surface-card border border-border-default rounded-2xl p-5 sm:p-8 shadow-sm space-y-5 text-body-sm">
        <h1 id="reset-heading" ref={heading} tabIndex={-1} className="font-bold text-[22px] tracking-tight">{titles[step]}</h1>
        {step === 'request' && (
          <form method="post" onSubmit={begin} className="space-y-4">
            <p className="text-text-secondary">Enter the email address you used to sign up for HireOnyx.</p>
            <label className="block font-medium">
              Email address
              <input required type="email" autoComplete="username" maxLength={254} className={field}
                readOnly={!!busy} value={email} onChange={e => setEmail(e.target.value)} />
            </label>
            <button type="submit" disabled={!!busy} className={primary}>{busy ? 'Requesting…' : 'Send reset code'}</button>
            <button type="submit" value="existing" disabled={!!busy} className={action}>I already have a code</button>
          </form>
        )}
        {step === 'reset' && (
          <form method="post" onSubmit={reset} className="space-y-4">
            <p className="text-text-secondary [overflow-wrap:anywhere]">
              If an eligible account uses <strong>{email.trim()}</strong>, check its inbox for the latest eight-digit code.
              Each code expires in ten minutes and allows five attempts.
            </p>
            <button type="button" className={action} onClick={editEmail} disabled={!!busy}>Change email address</button>
            <input hidden type="text" autoComplete="username" value={email.trim()} readOnly />
            <label className="block font-medium">
              Reset code
              <input required name="code" ref={codeInput} type="text" inputMode="numeric" autoComplete="one-time-code"
                pattern="[0-9]{8}" maxLength={8} placeholder="8 digits" className={field} readOnly={!!busy} />
            </label>
            <div>
              <label className="block font-medium">
                New password
                <input required name="newPassword" type="password" autoComplete="new-password" aria-describedby="reset-rules"
                  readOnly={!!busy} className={field} />
              </label>
              <p id="reset-rules" className="mt-1 text-text-secondary">Use at least 15 characters and at most 72 UTF-8 bytes.</p>
            </div>
            <label className="block font-medium">
              Confirm new password
              <input required name="confirmation" type="password" autoComplete="new-password" className={field} readOnly={!!busy} />
            </label>
            <button type="submit" disabled={!!busy} className={primary}>{busy === 'reset' ? 'Resetting…' : 'Reset password'}</button>
            <div>
              <button type="button" disabled={!!busy || remaining > 0} className={action} onClick={sendCode}>
                {busy === 'send' ? 'Requesting…' : 'Resend code'}{remaining > 0 && ` (${remaining}s)`}
              </button>
              <p className="text-text-secondary mt-1">Up to five requests per hour. A new code replaces the previous one.</p>
            </div>
          </form>
        )}
        {step === 'complete' && (
          <p role="status" className="text-text-secondary">You’re signed out on every device. Sign in with your new password.</p>
        )}
        {error && <p role="alert" className="text-error">{error}</p>}
        <Link to="/login" state={{ from: state?.from }} className={'inline-block ' + action}>
          {step === 'complete' ? 'Sign in' : 'Back to sign in'}
        </Link>
      </div>
    </section>
  );
}
