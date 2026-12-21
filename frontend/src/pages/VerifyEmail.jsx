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
    <div className="max-w-xl mx-auto px-4 py-10 md:py-16 space-y-6">
      <header>
        <h1 className="font-bold text-[26px] text-text-primary">Verify your email</h1>
        <p className="text-body-base text-text-secondary mt-2">
          Confirm your email before importing a PDF, comparing skills, applying or reporting a job. We use this address for application confirmations and status updates.
        </p>
        {previous?.startsWith('/jobs/') && (
          <p className="text-body-sm text-text-secondary mt-2">You’ll return to this job after verification.</p>
        )}
      </header>
      <EmailVerification heading="Account email" verified={false} />
      <div className="flex flex-wrap items-center justify-between gap-4 text-body-sm">
        <Link className="text-primary font-medium hover:underline" to={previous ?? '/jobs'}>
          {previous?.startsWith('/jobs/') ? 'Back to job' : 'Browse jobs'}
        </Link>
        <Link className="text-primary font-medium hover:underline" to="/dashboard">My applications</Link>
      </div>
    </div>
  );
}
