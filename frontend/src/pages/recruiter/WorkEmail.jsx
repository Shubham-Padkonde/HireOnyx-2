import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import { onboarding } from './onboarding';

export default function WorkEmail({ verified, reload }) {
  const { profile, refreshProfile } = useAuth();
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState('');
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

  async function send() {
    setBusy('send');
    setSent(false);
    setError('');
    try {
      const result = await onboarding.sendCode();
      setCode('');
      setRemaining(result.resend_after);
      setResendAt(Date.now() + result.resend_after * 1000);
      setSent(true);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  async function confirm(event) {
    event.preventDefault();
    setBusy('confirm');
    setError('');
    try {
      await onboarding.confirm(code);
      setCode('');
      try {
        await refreshProfile();
      } finally {
        // Check server state even when refreshing the profile fails.
        reload();
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy('');
    }
  }

  return (
    <section aria-label="Work email" className="bg-surface-card border border-border-default rounded-xl p-5 sm:p-6">
      <div className="flex flex-wrap justify-between items-start gap-2">
        <div>
          <h2 className="text-headline-sm text-text-primary">Work email</h2>
          <p className="text-body-base text-text-secondary mt-1 [overflow-wrap:anywhere]">{profile.email}</p>
        </div>
        {verified && <span className="rounded-full px-3 py-1 bg-score-high-bg text-score-high-text text-body-sm font-medium">Email confirmed</span>}
      </div>
      {!verified && (
        <div className="mt-4 space-y-4">
          <p className="text-body-base text-text-secondary">Use a test mailbox you control. Enter the code in this tab. If you sign out or reload the browser, request a new code.</p>
          <button type="button" disabled={!!busy || remaining > 0} onClick={send}
            className="min-h-11 px-4 py-2 text-body-base font-semibold bg-accent-light text-primary rounded-lg disabled:opacity-60">
            {busy === 'send' ? 'Sending…' : sent ? 'Resend code' : 'Send verification code'}
            {remaining > 0 && ` (${remaining}s)`}
          </button>
          {sent && <p role="status" className="text-body-sm text-text-secondary">Check your inbox for the latest eight-digit code. It expires in ten minutes.</p>}
          <form onSubmit={confirm}>
            <label htmlFor="work-code" className="block text-body-sm font-medium text-text-primary mb-2">Verification code</label>
            <div className="flex flex-col sm:flex-row gap-3">
              <input id="work-code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{8}"
                maxLength={8} placeholder="8 digits" value={code} onChange={e => setCode(e.target.value.trim())}
                className="min-w-0 min-h-11 px-3 border border-border-default bg-surface-container-low rounded-lg text-text-primary font-mono" />
              <button disabled={!!busy || !/^[0-9]{8}$/.test(code)} type="submit"
                className="min-h-11 py-2 px-5 text-body-base font-semibold bg-primary-container text-white rounded-lg disabled:opacity-50">
                {busy === 'confirm' ? 'Confirming…' : 'Confirm email'}
              </button>
            </div>
          </form>
          {error && <p role="alert" className="text-body-base text-error">{error}</p>}
        </div>
      )}
    </section>
  );
}
