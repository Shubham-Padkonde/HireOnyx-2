import { Link, Navigate, useLocation } from 'react-router-dom';
import EmailVerification from '../components/auth/EmailVerification';
import { useAuth } from '../context/AuthContext';
import { verificationState } from '../lib/destination';

export default function VerifyEmail() {
  const { profile } = useAuth();
  const { state } = useLocation();
  const previous = verificationState(state?.from)?.from;

  if (profile.email_verified === true) {
    return <Navigate to={previous ?? '/dashboard'} replace />;
  }

  return (
    <section className="auth-settings" aria-labelledby="verify-heading">
      <header>
        <h1 id="verify-heading" className="auth-title">Verify your email</h1>
        <p className="auth-description">
          Confirm your email before importing a PDF, comparing skills, applying or reporting a job.
          We use this address for application confirmations and status updates.
        </p>
        {previous?.startsWith('/jobs/') && (
          <p className="auth-description">You’ll return to this job after verification.</p>
        )}
      </header>
      <EmailVerification heading="Account email" verified={false} />
      <div className="auth-line">
        <Link className="auth-link" to={previous ?? '/jobs'}>
          {previous?.startsWith('/jobs/') ? 'Back to job' : 'Browse jobs'}
        </Link>
        <Link className="auth-link" to="/dashboard">My applications</Link>
      </div>
    </section>
  );
}
