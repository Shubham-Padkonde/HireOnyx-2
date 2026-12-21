import { useState } from 'react';
import toast from 'react-hot-toast';
import { useAuth } from '../context/AuthContext';
import { api } from '../lib/api';
import { formatDate } from '../lib/utils';
import ListingDetails from './recruiter/ListingDetails';
import LoadState from './recruiter/LoadState';
import useResource from './recruiter/useResource';

const primaryButton = 'px-4 py-2 bg-primary-container text-white rounded-lg font-semibold text-body-sm hover:opacity-90 disabled:opacity-50';
const dangerButton = 'px-4 py-2 border border-border-default text-error rounded-lg font-semibold text-body-sm hover:bg-surface-container-low disabled:opacity-50';

function CompanyChecks({ job, decide, saving }) {
  const [email, setEmail] = useState('');

  function verify(event) {
    event.preventDefault();
    if (email.trim().toLowerCase() !== job.recruiter_email.toLowerCase()) {
      toast.error('The verified mailbox must match the recruiter’s account.');
      return;
    }
    decide(() => api.review.membership(job.membership_id, {
      company_verified: true,
      work_email: email.trim().toLowerCase(),
      mailbox_verified: true,
      authority_verified: true,
    }));
  }

  function revoke() {
    if (window.confirm('Revoke this recruiter’s authority for this company? Their listings here will close and they will lose applicant access.')) {
      decide(() => api.review.membership(job.membership_id, { company_verified: false }));
    }
  }

  if (job.company_verified) {
    return <button type="button" onClick={revoke} disabled={saving} className={dangerButton}>Revoke company access</button>;
  }
  return (
    <form onSubmit={verify} className="space-y-3 text-body-sm text-text-primary">
      <label className="block">
        Confirm the independently verified work email
        <input type="email" required autoComplete="off" value={email} onChange={e => setEmail(e.target.value)}
          className="block w-full max-w-md h-10 mt-1 px-3 bg-surface-card border border-border-default rounded-lg" />
      </label>
      <label className="flex gap-2 items-start">
        <input type="checkbox" required className="mt-0.5" />
        I confirmed that this recruiter controls the work mailbox.
      </label>
      <label className="flex gap-2 items-start">
        <input type="checkbox" required className="mt-0.5" />
        I separately confirmed the recruiter’s hiring authority with this company.
      </label>
      <p className="text-text-secondary">Verification allows all approved, unpaused jobs for this recruiter and company to appear publicly.</p>
      <button type="submit" disabled={saving} className={primaryButton}>Verify company access</button>
    </form>
  );
}

function ReviewGroup({ jobs, reviewerId, saving, decide }) {
  const recruiter = jobs[0];
  const own = reviewerId === recruiter.recruiter_id;

  return (
    <article className="rounded-xl bg-surface-card border border-border-default divide-y divide-border-default [overflow-wrap:anywhere]">
      <div className="p-5 bg-surface-container-low rounded-t-xl space-y-3">
        <div>
          <h2 className="text-headline-sm font-semibold text-text-primary"><bdi>{recruiter.company}</bdi></h2>
          <p className="text-body-base text-text-secondary">
            <bdi>{recruiter.recruiter_name}</bdi> · <bdi>{recruiter.recruiter_email}</bdi>
          </p>
          <p className="text-body-sm font-medium text-text-primary mt-1">
            {recruiter.company_verified ? 'Company authority verified' : 'Company authority unverified'}
          </p>
        </div>
        {own ? (
          <p className="text-body-sm text-text-secondary">Another reviewer must handle your listings and company access.</p>
        ) : (
          <CompanyChecks job={recruiter} decide={decide} saving={saving} />
        )}
      </div>
      {jobs.map(job => (
        <details key={job.id} className="p-5">
          <summary className="cursor-pointer text-text-primary text-body-base font-semibold">
            <bdi>{job.title}</bdi>
            <span className="ml-2 text-body-sm text-text-secondary">
              {job.review_status} · {job.is_active ? 'Unpaused' : 'Paused'} · Submitted {formatDate(job.created_at)}
            </span>
          </summary>
          <div className="mt-4"><ListingDetails job={job} /></div>
          {!own && (
            <div className="flex flex-wrap items-center gap-3 mt-5">
              {job.review_status !== 'approved' && (
                job.company_verified ? (
                  <button disabled={saving} className={primaryButton}
                    onClick={() => decide(() => api.review.job(job.id, { review_status: 'approved' }))}>
                    Approve listing
                  </button>
                ) : <p className="text-body-sm text-text-secondary">Verify company access before approving this listing.</p>
              )}
              {job.review_status !== 'rejected' && (
                <button disabled={saving} className={dangerButton}
                  onClick={() => decide(() => api.review.job(job.id, { review_status: 'rejected' }))}>
                  Reject listing
                </button>
              )}
            </div>
          )}
        </details>
      ))}
    </article>
  );
}

export default function Review() {
  const { profile } = useAuth();
  const { data, loading, error, reload } = useResource(api.review.jobs);
  const [saving, setSaving] = useState(false);
  const [search, setSearch] = useState('');
  const [pendingOnly, setPendingOnly] = useState(false);
  const groups = new Map();
  const query = search.trim().toLowerCase();
  for (const job of data?.jobs ?? []) {
    if (pendingOnly && job.review_status !== 'pending') continue;
    if (![job.title, job.company, job.recruiter_email, job.recruiter_name].some(value => value?.toLowerCase().includes(query))) continue;
    if (!groups.has(job.membership_id)) groups.set(job.membership_id, []);
    groups.get(job.membership_id).push(job);
  }

  async function decide(submit) {
    setSaving(true);
    try {
      await submit();
      toast.success('Review saved.');
      reload();
    } catch (err) {
      toast.error(err.message || 'Review could not be saved.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="max-w-4xl mx-auto px-4 py-8 space-y-5">
      <h1 className="font-bold text-[26px] tracking-tight text-text-primary">Company and listing review</h1>
      <p className="text-body-base text-text-secondary">
        This demo uses manual verification. Use fictional records only. Check each recruiter’s work mailbox and
        company authority independently before recording a decision. Approving an unpaused listing makes it public.
      </p>
      <div className="flex flex-wrap items-center gap-4 text-body-sm text-text-primary">
        <input type="search" value={search} onChange={e => setSearch(e.target.value)}
          className="bg-surface-card border border-border-default rounded-lg px-3 h-10 flex-1 basis-60 min-w-0"
          aria-label="Search listings" placeholder="Search roles, companies or recruiters" />
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={pendingOnly} onChange={e => setPendingOnly(e.target.checked)} />
          Pending listings only
        </label>
        <button onClick={reload} disabled={saving || loading} className="text-primary hover:underline">Refresh</button>
      </div>
      {loading || error ? <LoadState label="reviews" error={error} reload={reload} /> : (
        groups.size === 0 ? <p className="text-body-base text-text-secondary">No listings to show.</p> :
          Array.from(groups, ([id, jobs]) => (
            <ReviewGroup key={id} jobs={jobs} reviewerId={profile.id} saving={saving} decide={decide} />
          ))
      )}
    </div>
  );
}
