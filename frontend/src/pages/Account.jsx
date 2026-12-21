import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { request } from '../lib/api';

const fieldStyle = 'mt-1 block w-full min-h-11 px-3 rounded-lg bg-surface-container-low border border-border-default text-body-base text-text-primary';

export default function Account() {
  const { profile, clearSession } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function changePassword(event) {
    event.preventDefault();
    if (saving) return;
    const form = event.currentTarget;
    const fields = new FormData(form);
    const currentPassword = fields.get('currentPassword');
    const newPassword = fields.get('newPassword');
    if (!newPassword.trim() || newPassword.includes('\0') || [...newPassword].length < 15 ||
        new TextEncoder().encode(newPassword).length > 72) {
      setError('Use a nonblank password with at least 15 characters and at most 72 UTF-8 bytes.');
      return;
    }
    if (newPassword === currentPassword) {
      setError('Choose a password different from your current password.');
      return;
    }
    if (newPassword !== fields.get('confirmation')) {
      setError('The new passwords do not match.');
      return;
    }

    setSaving(true);
    setError('');
    try {
      await request('/api/auth/password', { method: 'POST', body: { currentPassword, newPassword } });
    } catch (err) {
      setError(err.message || 'Unable to change your password.');
      setSaving(false);
      return;
    }

    form.reset();
    clearSession();
    navigate('/login', { replace: true });
    toast.success('Password changed. Sign in again with your new password.');
  }

  return (
    <div className="max-w-lg mx-auto px-4 py-10">
      <section className="bg-surface-card border border-border-default rounded-2xl shadow-sm p-5 sm:p-8">
        <h1 className="text-[24px] font-bold text-text-primary">Account</h1>
        <p className="mt-1 text-body-base text-text-secondary [overflow-wrap:anywhere]">{profile.email}</p>
        <h2 className="text-headline-sm text-text-primary mt-7">Change password</h2>
        <p className="text-body-sm text-text-secondary mt-1">Changing your password signs you out on every device.</p>
        <form method="post" onSubmit={changePassword} className="mt-5 space-y-4 text-body-sm font-medium text-text-primary">
          <input hidden readOnly type="text" autoComplete="username" value={profile.email} />
          <label className="block">
            Current password
            <input required name="currentPassword" type="password" autoComplete="current-password" className={fieldStyle} />
          </label>
          <div>
            <label className="block">
              New password
              <input required name="newPassword" type="password" autoComplete="new-password" aria-describedby="password-rules" className={fieldStyle} />
            </label>
            <p id="password-rules" className="mt-1 text-body-sm text-text-secondary">Use at least 15 characters and at most 72 UTF-8 bytes.</p>
          </div>
          <label className="block">
            Confirm new password
            <input required name="confirmation" type="password" autoComplete="new-password" className={fieldStyle} />
          </label>
          {error && <p role="alert" className="text-error text-body-sm">{error}</p>}
          <button disabled={saving} type="submit"
            className="w-full min-h-11 py-2 px-4 font-semibold bg-primary-container text-white rounded-lg hover:opacity-90 disabled:opacity-50">
            {saving ? 'Changing password…' : 'Change password'}
          </button>
        </form>
      </section>
    </div>
  );
}
