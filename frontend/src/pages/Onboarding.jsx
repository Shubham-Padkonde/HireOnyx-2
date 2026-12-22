import { useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import RecruiterLayout from '../components/layout/RecruiterLayout';
import { formatDate } from '../lib/utils';
import CompanyRequest from './recruiter/CompanyRequest';
import { Glyph, Heading } from './recruiter/Workspace';
import LoadState from './recruiter/LoadState';
import EmailVerification from '../components/auth/EmailVerification';
import ReverificationDate from '../components/auth/ReverificationDate';
import { approvedCompanies, onboarding } from './recruiter/onboarding';
import useResource from './recruiter/useResource';

const labels = { pending: 'Pending review', approved: 'Approved', rejected: 'Rejected', revoked: 'Access revoked' };

function Companies({ access, reload }) {
  const { memberships, email_verified: verified } = access;
  const approved = new Set(approvedCompanies(access));
  const [editing, setEditing] = useState(memberships.length ? null : 'new');

  function submitted() {
    toast.success('Company request submitted for review.');
    reload();
  }

  return (
    <section aria-label="Company access" className="hr-companies">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-headline-sm text-text-primary">Company access</h2>
        {verified && !editing && (
          <button type="button" onClick={() => setEditing('new')}
            className="hr-btn hr-small"><Glyph>add</Glyph>Add another company</button>
        )}
      </div>
      {!verified && (
        <p className="hr-panel hr-pad hr-note"><Glyph>lock</Glyph> Confirm your work email to submit a company request.</p>
      )}
      {verified && editing === 'new' && (
        <div className="hr-panel hr-pad">
          <CompanyRequest onSaved={submitted} onCancel={memberships.length ? () => setEditing(null) : undefined} />
        </div>
      )}
      {memberships.map(link => {
        const active = approved.has(link);
        const needsReview = link.review_status === 'approved' && !active;
        const retry = needsReview || ['rejected', 'revoked'].includes(link.review_status);
        return (
          <article key={link.membership_id} className="hr-panel hr-pad hr-company">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <h3 className="text-[1rem] font-semibold text-text-primary"><bdi>{link.company}</bdi></h3>
                <p className="text-body-sm text-text-secondary">{link.position && `${link.position} · `}Submitted {formatDate(link.submitted_at)}</p>
              </div>
              <span className={`rounded-full px-3 py-1 text-body-sm font-medium ${active ? 'bg-score-high-bg text-score-high-text' : retry ? 'bg-surface-container-low text-error' : 'bg-score-mid-bg text-score-mid-text'}`}>
                {needsReview ? 'Reverification required' : labels[link.review_status]}
              </span>
            </div>
            {link.reviewed_at && <p className="text-body-sm text-text-secondary">Reviewed {formatDate(link.reviewed_at)}</p>}
            <ReverificationDate membership={link} className="text-body-sm text-text-secondary" />
            {needsReview && (
              <p className="text-body-sm text-text-primary">
                Hiring access is inactive. Reapply with current evidence. Previously approved jobs will return to the review queue and need individual approval.
              </p>
            )}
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
                className="hr-btn hr-primary"><Glyph>add</Glyph>Post a job
              </Link>
            )}
            {retry && verified && !editing && (
              <button type="button" onClick={() => setEditing(link.membership_id)} className="hr-btn">
                {needsReview ? 'Reapply for access' : 'Update request'}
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
      <Heading title="Recruiter verification" description={data?.email_verified ? 'Manage the companies you represent.' : 'Confirm your work email before requesting company access.'}>
        <button type="button" disabled={loading} onClick={reload} className="hr-btn"><Glyph>refresh</Glyph>Refresh status</button>
      </Heading>
      {loading || error ? <LoadState label="verification status" reload={reload} error={error} /> : (
        <div className="hr-onboard">
          <div>
            <EmailVerification heading="Work email" verified={data.email_verified} reload={reload} />
            <div className="hr-guide">
              <h2>How verification works</h2>
              <ol>
                <li><Glyph>domain</Glyph><div>
                  <strong>Company approval</strong>
                  <p>An administrator verifies your hiring authority for each company. Approval lasts up to 180 days. When it expires, reapply here.</p>
                </div></li>
                <li><Glyph>work_outline</Glyph><div>
                  <strong>Job approval</strong>
                  <p>Each listing gets a separate review before candidates can see it.</p>
                </div></li>
              </ol>
            </div>
          </div>
          <Companies access={data} reload={reload} />
        </div>
      )}
    </RecruiterLayout>
  );
}
