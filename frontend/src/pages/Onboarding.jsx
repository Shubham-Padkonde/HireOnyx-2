import { useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import RecruiterLayout from '../components/layout/RecruiterLayout';
import { formatDate } from '../lib/utils';
import CompanyRequest from './recruiter/CompanyRequest';
import LoadState from './recruiter/LoadState';
import EmailVerification from '../components/auth/EmailVerification';
import { approvedCompanies, onboarding } from './recruiter/onboarding';
import useResource from './recruiter/useResource';

const labels = { pending: 'Pending review', approved: 'Approved', rejected: 'Rejected', revoked: 'Access revoked' };

function Companies({ access, reload }) {
  const { memberships, email_verified: verified } = access;
  const approved = approvedCompanies(access);
  const [editing, setEditing] = useState(memberships.length ? null : 'new');

  function submitted() {
    toast.success('Company request submitted for review.');
    reload();
  }

  return (
    <section aria-label="Company access" className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-headline-sm text-text-primary">Company access</h2>
        {verified && !editing && (
          <button type="button" onClick={() => setEditing('new')}
            className="min-h-11 px-4 py-2 rounded-lg text-primary bg-accent-light text-body-sm font-semibold">Add another company</button>
        )}
      </div>
      {!verified && (
        <p className="text-body-base text-text-secondary">Confirm your work email to submit a company request.</p>
      )}
      {verified && editing === 'new' && (
        <div className="bg-surface-card p-5 sm:p-6 rounded-xl border border-border-default">
          <CompanyRequest onSaved={submitted} onCancel={memberships.length ? () => setEditing(null) : undefined} />
        </div>
      )}
      {memberships.map(link => {
        const active = approved.includes(link);
        const needsReview = link.review_status === 'approved' && !active;
        const retry = needsReview || ['rejected', 'revoked'].includes(link.review_status);
        return (
          <article key={link.membership_id} className="bg-surface-card p-5 sm:p-6 rounded-xl border border-border-default space-y-3 [overflow-wrap:anywhere]">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-[16px] font-semibold text-text-primary"><bdi>{link.company}</bdi></h3>
                <p className="text-body-sm text-text-secondary">{link.position && `${link.position} · `}Submitted {formatDate(link.submitted_at)}</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-body-sm font-medium ${active ? 'bg-score-high-bg text-score-high-text' : retry ? 'bg-surface-container-low text-error' : 'bg-score-mid-bg text-score-mid-text'}`}>
                {needsReview ? 'Verification required' : labels[link.review_status]}
              </span>
            </div>
            {link.reviewed_at && <p className="text-body-sm text-text-secondary">Reviewed {formatDate(link.reviewed_at)}</p>}
            {link.evidence && editing !== link.membership_id && (
              <details className="text-body-sm text-text-secondary">
                <summary className="cursor-pointer text-primary">View submitted evidence</summary>
                <p className="mt-2">{link.website}</p>
                <p className="mt-2 whitespace-pre-wrap">{link.evidence}</p>
              </details>
            )}
            {link.review_reason && (
              <p className="text-body-base text-text-primary whitespace-pre-wrap"><strong>Reviewer feedback</strong><br />{link.review_reason}</p>
            )}
            {active && (
              <Link to={`/post-job?membership=${encodeURIComponent(link.membership_id)}`}
                className="inline-flex min-h-11 px-5 py-2 items-center justify-center rounded-lg bg-primary-container text-white text-body-base font-semibold">
                Post a job
              </Link>
            )}
            {retry && verified && !editing && (
              <button type="button" onClick={() => setEditing(link.membership_id)} className="min-h-11 text-body-sm text-primary font-medium hover:underline">
                Update request
              </button>
            )}
            {verified && editing === link.membership_id && (
              <CompanyRequest membership={link} onSaved={submitted} onCancel={() => setEditing(null)} />
            )}
          </article>
        );
      })}
    </section>
  );
}

export default function Onboarding() {
  const { data, loading, error, reload } = useResource(onboarding.load);
  return (
    <RecruiterLayout>
      <div className="max-w-3xl mx-auto px-4 md:px-8 py-8 space-y-6">
        <header>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="font-bold text-[26px] tracking-tight text-text-primary">Recruiter verification</h1>
            <button type="button" disabled={loading} onClick={reload} className="min-h-11 px-2 text-primary text-body-sm hover:underline">Refresh status</button>
          </div>
          <p className="text-body-base text-text-secondary mt-2">
            An administrator checks your authority to hire for each company before you can submit a job.
            Every job also needs its own approval before candidates can see it.
          </p>
        </header>
        {loading || error ? <LoadState label="verification status" reload={reload} error={error} /> : (
          <>
            <EmailVerification heading="Work email" verified={data.email_verified} reload={reload} />
            <Companies access={data} reload={reload} />
          </>
        )}
      </div>
    </RecruiterLayout>
  );
}
