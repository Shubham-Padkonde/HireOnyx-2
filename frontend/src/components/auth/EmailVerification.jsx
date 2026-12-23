import { useResendTimer } from '../../lib/useResendTimer';
import '../../styles/auth.css';
import { useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { request } from '../../lib/api';

export default function EmailVerification({ verified, reload, heading }) {
  const { profile, refreshProfile } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [remaining, startCooldown] = useResendTimer();
  const [sent, setSent] = useState(false);
  const [error, setError] = useState('');

  function showError(err) {
    if (err.status === 409) {
      // A second tab may already have verified this address.
      setCode('');
      setSent(false);
      setNeedsRefresh(true);
    }
    setError(err.message);
  }

  async function send() {
    if (busy || remaining) return;
    setBusy('send');
    setError('');
    try {
      const result = await request('/api/email/request', { method: 'POST' });
      setCode('');
      startCooldown(result.resend_after);
      setSent(true);
    } catch (err) {
      if (err.status !== 429) setSent(false);
      if (err.outcomeUnknown) {
        startCooldown(60);
        setError('We couldn’t confirm delivery. Check your inbox for a new code before requesting another.');
        return;
      }
      showError(err);
    } finally {
      setBusy('');
    }
  }

  async function confirm(event) {
    event.preventDefault();
    if (busy || (!needsRefresh && !/^[0-9]{8}$/.test(code))) return;
    setBusy('confirm');
    setError('');
    try {
      if (!needsRefresh) {
        await request('/api/email/confirm', { method: 'POST', body: { code } });
        setCode('');
        setSent(false);
        setNeedsRefresh(true);
      }
      // A successful code is single-use. If refreshing fails, retry the profile
      // request instead of asking the user to enter that code again.
      const current = await refreshProfile();
      if (current?.email_verified === false) {
        setNeedsRefresh(false);
        setError('Your email has not been confirmed. Request a fresh code.');
      }
      reload?.();
    } catch (err) {
      if (!needsRefresh && err.outcomeUnknown) {
        setCode('');
        setNeedsRefresh(true);
        setError('We lost the response. Refresh your verification status before trying another code.');
        return;
      }
      showError(err);
    } finally {
      setBusy('');
    }
  }

  return (
    <section aria-label={heading} className="auth-panel">
      <div className="auth-line">
        <div>
          <h2 className="auth-subtitle">{heading}</h2>
          <p className="auth-muted">{profile.email}</p>
        </div>
        {verified && <span className="auth-confirmed">Email confirmed</span>}
      </div>
      {!verified && needsRefresh && (
        <div className="auth-form">
          {busy && <p role="status" className="auth-muted">Checking your account…</p>}
          {error && <p role="alert" className="auth-error">{error}</p>}
          <button type="button" disabled={!!busy} onClick={confirm} className="auth-primary">
            Refresh verification status
          </button>
        </div>
      )}
      {!verified && !needsRefresh && (
        <>
          <p className="auth-muted">
            {sent ? 'Enter the latest code in this tab.' : 'Request an email or enter the latest code you requested in this tab.'}{' '}
            You can still use it after refreshing this tab. If you sign out and sign in again, request a new code.
          </p>
          <button type="button" disabled={!!busy || remaining > 0} onClick={send} className="auth-secondary">
            {busy === 'send' ? 'Sending…' : sent ? 'Resend code' : 'Send verification code'}
            {remaining > 0 && ` (${remaining}s)`}
          </button>
          {sent && (
            <p role="status" className="auth-muted">
              {import.meta.env.VITE_STAGING_ACCESS === 'true'
                ? 'Check the staging owner’s inbox for the eight-digit code.'
                : 'Check your inbox for an eight-digit code.'}{' '}
              It expires in ten minutes. Never share it.
            </p>
          )}
          <form method="post" onSubmit={confirm} className="auth-form">
            <div className="auth-field">
              <label htmlFor="verification-code">Verification code</label>
              <input id="verification-code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}"
                maxLength={8} placeholder="8 digits" value={code} onChange={e => setCode(e.target.value.trim())}
                readOnly={!!busy} className="auth-input auth-code" />
            </div>
            <button disabled={!!busy || !/^[0-9]{8}$/.test(code)} type="submit" className="auth-primary">
              {busy === 'confirm' ? 'Confirming…' : 'Confirm email'}
            </button>
          </form>
          {error && <p role="alert" className="auth-error">{error}</p>}
        </>
      )}
    </section>
  );
}
