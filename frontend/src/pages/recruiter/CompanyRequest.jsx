import { useState } from 'react';
import { onboarding } from './onboarding';

const inputClass = 'block mt-1.5 w-full min-h-11 rounded-lg border border-border-default bg-surface-container-low px-3 py-2 text-body-base text-text-primary';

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
    <form onSubmit={submit} className="space-y-4 text-body-sm font-medium text-text-primary">
      <h3 className="text-[16px] font-semibold">{membership ? 'Update verification request' : 'Request company access'}</h3>
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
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
        Explain how an administrator can verify your role, for example through a staff directory.
        Use fictional evidence for this demo. Omit personal IDs, confidential documents and passwords.
      </p>
      {error && <p role="alert" className="text-body-base text-error">{error}</p>}
      <div className="flex flex-wrap gap-3">
        <button type="submit" disabled={saving}
          className="min-h-11 py-2 px-5 text-body-base font-semibold bg-primary-container text-white rounded-lg disabled:opacity-50">
          {saving ? 'Submitting…' : membership ? 'Resubmit request' : 'Request verification'}
        </button>
        {onCancel && (
          <button type="button" disabled={saving} onClick={onCancel}
            className="min-h-11 px-4 py-2 rounded-lg border border-border-default text-text-secondary hover:text-text-primary">Cancel</button>
        )}
      </div>
    </form>
  );
}
