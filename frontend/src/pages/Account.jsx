import { PasswordField } from '../components/auth/AuthFrame';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { request } from '../lib/api';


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
    <section className="auth-settings" aria-labelledby="account-heading">
      <header>
        <h1 className="auth-title" id="account-heading">Account</h1>
        <p className="auth-description">{profile.email}</p>
        <Link className="auth-link" to="/privacy">How we use your data</Link>
      </header>
      <div className="auth-panel">
        <div>
          <h2 className="auth-subtitle">Change password</h2>
          <p className="auth-muted">Changing your password signs you out on every device.</p>
        </div>
        <form method="post" onSubmit={changePassword} className="auth-form">
          <input hidden readOnly type="text" autoComplete="username" value={profile.email} />
          <PasswordField id="current-password" label="Current password" name="currentPassword" autoComplete="current-password" />
          <PasswordField id="new-password" label="New password" name="newPassword" autoComplete="new-password"
            aria-describedby="password-rules"
            hint={<p id="password-rules" className="auth-hint">Use at least 15 characters and at most 72 UTF-8 bytes.</p>} />
          <PasswordField id="confirm-password" label="Confirm new password" name="confirmation" autoComplete="new-password" />
          {error && <p role="alert" className="auth-error">{error}</p>}
          <button disabled={saving} type="submit" className="auth-primary">
            {saving ? 'Changing password…' : 'Change password'}
          </button>
        </form>
      </div>
    </section>
  );
}
