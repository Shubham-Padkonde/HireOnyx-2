import { Link } from 'react-router-dom';
import { approvedCompanies, onboarding } from './onboarding';
import LoadState from './LoadState';
import useResource from './useResource';

export default function CompanyAccess() {
  const { loading, data, error, reload } = useResource(onboarding.load);
  if (loading || error) return <LoadState label="company access" error={error} reload={reload} />;

  const approved = approvedCompanies(data).length;
  const pending = data.memberships.filter(item => item.review_status === 'pending').length;
  const needsAttention = data.memberships.length - approved - pending;
  let message = 'Request verification for your first company to start posting jobs.';
  if (!data.email_verified) message = 'Confirm your work email to request company access.';
  else if (data.memberships.length) message = `${approved} approved · ${pending} pending · ${needsAttention} need attention`;

  return (
    <section className="mt-4 mb-6 flex flex-wrap items-center justify-between gap-4 rounded-xl bg-surface-card border border-border-default p-5">
      <div>
        <h2 className="text-[15px] font-semibold text-text-primary">Company access</h2>
        <p className="text-body-sm text-text-secondary mt-1">{message}</p>
      </div>
      <div className="flex flex-wrap items-center gap-4">
        <Link to="/recruiter/onboarding" className="text-body-base font-medium text-primary hover:underline">
          {data.email_verified ? 'Manage companies' : 'Verify work email'}
        </Link>
        {approved > 0 && (
          <Link to="/post-job" className="inline-flex items-center gap-2 min-h-11 px-5 bg-primary-container text-white font-semibold text-body-base rounded-lg hover:opacity-90">
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
            Post a job
          </Link>
        )}
      </div>
    </section>
  );
}
