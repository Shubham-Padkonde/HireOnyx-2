import { useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { useAuth } from '../../context/AuthContext';
import { request } from '../../lib/api';
import Icon from './Icon';

function endpoint() {
  return import.meta.env.VITE_STAGING_ACCESS === 'true' ? '/api/admin/enrollment' : '/api/admin/setup';
}

// Render the QR code in this tab. The setup key must never visit an image
// service, a navigable URL, clipboard, browser storage or an error message.
function Pairing({ email, secret, children }) {
  const [showKey, setShowKey] = useState(false);
  const issuer = import.meta.env.VITE_STAGING_ACCESS === 'true' ? 'HireOnyx staging' : 'HireOnyx';
  const label = encodeURIComponent(issuer) + ':' + encodeURIComponent(email);
  const uri = 'otpauth://totp/' + label + '?secret=' + secret +
    '&issuer=' + encodeURIComponent(issuer) + '&algorithm=SHA1&digits=6&period=30';

  return (
    <div className="ops-pairing">
      <span className="ops-step"><Icon name="verified_user" /> 2 of 2 · Authenticator</span>
      <h1>Link your authenticator</h1>
      <p>In your authenticator app, add an account and scan this QR code. Enter the six digits from the app below.</p>
      <QRCodeSVG role="img" aria-label="Authenticator setup QR code" value={uri} size={228} level="M" marginSize={4} />
      <button type="button" className="ops-inline" aria-expanded={showKey} onClick={() => setShowKey(!showKey)}>
        <Icon name="key" />{showKey ? 'Hide setup key' : 'Enter a setup key instead'}
      </button>
      {showKey && (
        <div className="ops-key">
          <p>Use <strong>{issuer}</strong> as the account name and select a time-based key.</p>
          <code>{secret}</code>
        </div>
      )}
      <p className="ops-privacy">Keep the QR code and key private. This screen clears after five minutes.</p>
      {children}
    </div>
  );
}

function EmailChallenge({ email, onPair, onRecheck }) {
  const { refreshProfile } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [sent, setSent] = useState(false);
  const [remaining, setRemaining] = useState(0);
  const input = useRef(null);
  const active = useRef(null);

  useEffect(() => () => active.current?.abort(), []);
  useEffect(() => {
    if (sent && !busy) input.current?.focus();
  }, [sent, busy]);
  useEffect(() => {
    if (!remaining) return;
    const timer = setTimeout(() => setRemaining(remaining - 1), 1000);
    return () => clearTimeout(timer);
  }, [remaining]);

  async function submit(event) {
    event.preventDefault();
    const confirm = sent && event.nativeEvent.submitter?.value !== 'resend';
    if (active.current || (confirm ? !/^\d{8}$/.test(code) : remaining)) return;
    const controller = new AbortController();
    active.current = controller;
    const { signal } = controller;
    setBusy(confirm ? 'verify' : 'send');
    setError('');
    setCode('');
    try {
      if (!confirm) {
        const result = await request(endpoint() + '/request', { method: 'POST', signal });
        if (signal.aborted) return;
        setSent(true);
        setRemaining(result.resend_after);
        return;
      }
      const result = await request(endpoint() + '/confirm', { method: 'POST', body: { code }, signal });
      if (signal.aborted) return;
      if (typeof result.secret !== 'string' || !/^[A-Z2-7]{32}$/.test(result.secret) ||
          !Number.isInteger(result.expires_in) || result.expires_in <= 0) {
        setError('Could not load the setup key. Request a new code.');
        return;
      }
      onPair(result.secret, Math.min(result.expires_in, 300));
      // Email has now been confirmed. A failed profile refresh must not
      // discard the setup key or cause a second code submission.
      refreshProfile().catch(() => {});
    } catch (err) {
      if (signal.aborted) return;
      if (err.status === 409) return onRecheck();
      if (err.status === 429) setError('Too many attempts. Please wait before requesting another code.');
      else setError(confirm ? 'Could not verify that code. Try the latest code or request another.'
        : 'Could not send the email. Try again shortly.');
    } finally {
      active.current = null;
      if (!signal.aborted) setBusy('');
    }
  }

  return (
    <div className="ops-pairing">
      <span className="ops-step"><Icon name="mail" /> 1 of 2 · Email confirmation</span>
      <h1>{sent ? 'Check your email' : 'Set up your authenticator'}</h1>
      <p>{sent ? 'Enter the eight-digit code sent to ' : 'First, confirm your admin email at '}
        <bdi>{email}</bdi>. {sent ? 'It expires in ten minutes.' : 'Then link an authenticator app on your phone.'}</p>
      <form onSubmit={submit}>
        {sent && (
          <>
            <label htmlFor="setup-code">Email code</label>
            <input id="setup-code" ref={input} autoComplete="one-time-code" type="text" inputMode="numeric"
              required pattern="[0-9]{8}" maxLength={8} placeholder="00000000" readOnly={!!busy}
              value={code} aria-invalid={Boolean(error)} aria-describedby={error ? 'ops-setup-error' : undefined}
              onChange={e => { setCode(e.target.value.replace(/\D/g, '')); setError(''); }} />
          </>
        )}
        {error && <p id="ops-setup-error" role="alert">{error}</p>}
        <button type="submit" className="ops-btn ops-primary" disabled={!!busy || (sent && code.length !== 8)}>
          {sent ? (busy === 'verify' ? 'Checking…' : 'Confirm email') : (busy ? 'Sending…' : 'Send email code')}
          <Icon name="arrow_forward" />
        </button>
        {sent && (
          <button type="submit" className="ops-inline" value="resend" formNoValidate disabled={!!busy || remaining > 0}>
            {busy === 'send' ? 'Sending…' : 'Resend code'}{remaining > 0 && ' (' + remaining + 's)'}
          </button>
        )}
      </form>
      <p className="ops-expiry"><Icon name="shield" />Never share a verification code, QR code or setup key.</p>
    </div>
  );
}

export default function Enrollment({ email, codeForm, children }) {
  const [step, setStep] = useState('checking');
  const [pairing, setPairing] = useState(null);

  useEffect(() => {
    // Discard the entire pairing or challenge subtree before a cached page
    // is restored. Check current server eligibility again on return.
    const hide = () => { setPairing(null); setStep('hidden'); };
    const restore = event => { if (event.persisted) setStep('checking'); };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', restore);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', restore);
    };
  }, []);

  useEffect(() => {
    if (step !== 'checking') return;
    const controller = new AbortController();
    const { signal } = controller;
    request(endpoint(), { signal }).then(
      data => {
        if (!signal.aborted) setStep(data.needsEnrollment === true ? 'email' : 'unlock');
      },
      () => { if (!signal.aborted) setStep('error'); }
    );
    return () => controller.abort();
  }, [step]);

  const deadline = pairing?.deadline;
  useEffect(() => {
    if (!deadline) return;
    const clear = () => { setPairing(null); setStep('expired'); };
    const check = () => { if (Date.now() >= deadline) clear(); };
    const timer = setTimeout(clear, Math.max(0, deadline - Date.now()));
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [deadline]);

  if (pairing) return <Pairing email={email} secret={pairing.secret}>{codeForm}</Pairing>;
  if (step === 'unlock') return children;
  if (step === 'email') return (
    <EmailChallenge email={email} onRecheck={() => setStep('checking')}
      onPair={(secret, ttl) => setPairing({ secret, deadline: Date.now() + ttl * 1000 })} />
  );
  if (step === 'expired' || step === 'error') return (
    <>
      <p role="status">{step === 'expired' ? 'The setup screen expired. Confirm your email again to continue.'
        : 'Could not check authenticator setup.'}</p>
      <button className="ops-btn ops-primary" type="button" onClick={() => setStep('checking')}>Try again</button>
    </>
  );
  return <p role="status">Checking authenticator setup…</p>;
}
