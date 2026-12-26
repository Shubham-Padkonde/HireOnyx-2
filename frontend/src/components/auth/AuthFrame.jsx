import { useState } from 'react';
import '../../styles/auth.css';

export function AuthLayout({ labelledBy, contentClassName = '', children }) {
  return (
    <section className="auth-entry" aria-labelledby={labelledBy}>
      <div className={`auth-entry-content ${contentClassName}`}>{children}</div>
      <div className="auth-photo">
        <img alt="" loading="lazy" width="1122" height="1402" src="/images/team.webp" />
      </div>
    </section>
  );
}

export default function AuthFrame({ title, description, children }) {
  return (
    <AuthLayout labelledBy="entry-heading">
      <header>
        <h1 id="entry-heading" className="auth-title">{title}</h1>
        <p className="auth-description">{description}</p>
      </header>
      {children}
    </AuthLayout>
  );
}

export function PasswordHint({ id }) {
  return (
    <p id={id} className="auth-hint">
      Use at least 15 characters and at most 72 UTF-8 bytes. Avoid predictable patterns, your email address and the name before the @.
    </p>
  );
}

export function PasswordField({ id, label, action, hint, ...input }) {
  const [visible, setVisible] = useState(false);
  return (
    <div className="auth-field">
      <div className="auth-line">
        <label htmlFor={id}>{label}</label>
        {action}
      </div>
      <div className="auth-password">
        <input {...input} id={id} type={visible ? 'text' : 'password'} required
          spellCheck={false} autoCapitalize="none" className="auth-input" />
        <button type="button" className="auth-eye" aria-controls={id}
          aria-label={(visible ? 'Hide ' : 'Show ') + label.toLowerCase()}
          onClick={() => setVisible(value => !value)}>
          <span aria-hidden="true" className="material-symbols-outlined">{visible ? 'visibility_off' : 'visibility'}</span>
        </button>
      </div>
      {hint}
    </div>
  );
}
