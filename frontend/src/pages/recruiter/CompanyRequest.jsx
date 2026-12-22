import { useState } from 'react';
import { onboarding } from './onboarding';

const inputClass = 'hr-input';

function validWebsite(value) {
  if (!/^https:\/\//i.test(value) || /\s/.test(value)) return false;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

export default function CompanyRequest({ membership, onSaved, onCancel }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  async function submit(event) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const fields = {
      company: membership?.company ?? data.get('company').trim(),
      position: data.get('position').trim(),
      website: data.get('website').trim(),
      evidence: data.get('evidence').trim(),
    };
    if (Object.values(fields).some(value => !value)) {
      setError('Complete every field before sending your request.');
      return;
    }
    if (!validWebsite(fields.website)) {
      setError('Enter the company’s public HTTPS address without login details.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await onboarding.submit(fields);
      onSaved();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={submit} className="hr-company-form">
      <h3 className="text-[16px] font-semibold">{membership ? 'Update verification request' : 'Request company access'}</h3>
      <div className="hr-fields">
        <label>
          Company name
          <input name="company" required autoComplete="organization" readOnly={!!membership} maxLength={160}
            defaultValue={membership?.company} className={inputClass} />
        </label>
        <label>
          Your role at the company
          <input name="position" required autoComplete="organization-title" maxLength={120}
            defaultValue={membership?.position} className={inputClass} />
        </label>
      </div>
      <label className="block">
        Company website
        <input name="website" type="url" autoComplete="url" required maxLength={500}
          defaultValue={membership?.website} className={inputClass} placeholder="https://example.com" />
      </label>
      <label className="block">
        Evidence of hiring authority
        <textarea name="evidence" required maxLength={2000} rows={4} aria-describedby="evidence-help"
          defaultValue={membership?.evidence} className={inputClass} />
      </label>
      <p id="evidence-help" className="text-body-sm text-text-secondary">
        {import.meta.env.VITE_STAGING_ACCESS === 'true'
          ? 'Use fictional evidence to describe how an administrator could verify your role.'
          : 'Explain how an administrator can confirm your hiring authority through a public source such as a staff directory.'}{' '}
        Omit personal IDs, confidential documents and passwords.
      </p>
      {error && <p role="alert" className="text-body-base text-error">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={saving}
          className="hr-btn hr-primary">
          {saving ? 'Submitting…' : membership ? 'Resubmit request' : 'Request verification'}
        </button>
        {onCancel && (
          <button type="button" disabled={saving} onClick={onCancel}
            className="hr-btn">Cancel</button>
        )}
      </div>
    </form>
  );
}
