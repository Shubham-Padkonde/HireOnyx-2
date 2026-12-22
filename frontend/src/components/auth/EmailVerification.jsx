import '../../styles/auth.css';
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { request } from '../../lib/api';

export default function EmailVerification({ verified, reload, heading }) {
  const { profile, refreshProfile } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
  const [needsRefresh, setNeedsRefresh] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const [sent, setSent] = useState(false);
  const [resendAt, setResendAt] = useState(0);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!resendAt) return;
    const timer = setInterval(() => {
      const seconds = Math.max(0, Math.ceil((resendAt - Date.now()) / 1000));
      setRemaining(seconds);
      if (!seconds) clearInterval(timer);
    }, 1000);
    return () => clearInterval(timer);
  }, [resendAt]);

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
    setBusy('send');
    setSent(false);
    setError('');
    try {
      const result = await request('/api/email/request', { method: 'POST' });
      setCode('');
      setRemaining(result.resend_after);
      setResendAt(Date.now() + result.resend_after * 1000);
      setSent(true);
    } catch (err) {
      showError(err);
    } finally {
      setBusy('');
    }
  }

  async function confirm(event) {
    event.preventDefault();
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
          <p className="auth-muted">{sent ? 'Enter the latest code in this tab.' : 'Select Send verification code to receive an email.'} If you sign out or reload the page, request a new code.</p>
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
