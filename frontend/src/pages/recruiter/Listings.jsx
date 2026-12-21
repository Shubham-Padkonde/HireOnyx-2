import { useState } from 'react';
import { Link } from 'react-router-dom';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { daysAgo } from '../../lib/utils';
import { listingStatus, canReviewApplications } from './listings';
import ListingDetails from './ListingDetails';

const STATUS_STYLES = {
  Open: 'text-score-high-text bg-score-high-bg',
  Paused: 'text-text-secondary bg-surface-container-high',
  Pending: 'text-score-mid-text bg-score-mid-bg',
  Rejected: 'text-error bg-surface-container-low',
  Revoked: 'text-error bg-surface-container-low',
};

export default function Listings({ jobs, reload, compact = false }) {
  const [filter, setFilter] = useState('All');
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const query = search.trim().toLowerCase();
  const filtered = jobs.filter(job =>
    (filter === 'All' || listingStatus(job) === filter) &&
    [job.title, job.company].some(text => text.toLowerCase().includes(query))
  );
  const visible = compact ? filtered.slice(0, 5) : filtered;

  async function toggle(job) {
    setSaving(true);
    try {
      await api.jobs.update(job.id, { is_active: !job.is_active });
      toast.success(job.is_active ? 'Job paused.' : 'Pause removed. Approval checks still apply.');
      reload();
    } catch (error) {
      toast.error(error.message || 'Could not update this listing.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-3 items-center mb-4">
        {!compact && (
          <div className="flex flex-wrap gap-1">
            {['All', ...Object.keys(STATUS_STYLES)].map(status => (
              <button key={status} onClick={() => setFilter(status)} aria-pressed={filter === status}
                className={`px-3 py-2 rounded-lg text-[13px] font-medium ${filter === status ? 'bg-accent-light text-primary' : 'text-text-secondary hover:text-primary'}`}>
                {status}
              </button>
            ))}
          </div>
        )}
        <input value={search} onChange={e => setSearch(e.target.value)}
          type="search" aria-label="Search by job title or company" placeholder="Search by job title or company"
          className="flex-1 min-w-0 h-10 px-3 bg-surface-card border border-border-default rounded-lg text-body-sm text-text-primary" />
        <button onClick={reload} disabled={saving} className="text-body-sm text-primary hover:underline">Refresh</button>
      </div>
      <div className="bg-surface-card border border-border-default rounded-xl divide-y divide-border-default">
        {visible.length === 0 && (
          <p className="text-body-base text-text-secondary p-8 text-center">
            {jobs.length ? 'No jobs match these filters.' : 'No jobs submitted yet.'}
          </p>
        )}
        {visible.map(job => {
          const status = listingStatus(job);
          return (
            <article key={job.id} className="px-4 sm:px-6 py-4 [overflow-wrap:anywhere]">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1 basis-56">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <h3 className="text-[15px] font-semibold text-text-primary">{job.title}</h3>
                    <span className={`px-2.5 py-1 rounded-full text-[11px] font-semibold ${STATUS_STYLES[status]}`}>{status}</span>
                    {!job.is_active && status !== 'Paused' && <span className="text-body-sm text-text-secondary">Also paused</span>}
                  </div>
                  <p className="text-body-sm text-text-secondary">{job.company} · {job.location} · Submitted {daysAgo(job.created_at)}</p>
                  <p className="text-body-sm text-text-secondary mt-1">
                    {job.company_verified ? 'Company authority verified' : 'Company authority unverified'} · Listing {job.review_status}
                  </p>
                  {job.company_verified && !job.can_resubmit && ['rejected', 'revoked'].includes(job.review_status) && (
                    <p className="mt-2 text-body-sm text-text-secondary">
                      To protect existing applications, submit any revised role as a new job.
                    </p>
                  )}
                  {job.review_reason && (
                    <p className="mt-2 text-body-base whitespace-pre-wrap"><strong>Reviewer feedback</strong><br />{job.review_reason}</p>
                  )}
                </div>
                <div className="flex flex-wrap gap-2 items-center text-body-sm font-medium">
                  {job.can_resubmit && (
                    <Link to={`/post-job?resubmit=${encodeURIComponent(job.id)}`}
                      className="rounded-lg bg-accent-light text-primary px-3 py-2 hover:underline">
                      Edit and resubmit
                    </Link>
                  )}
                  {canReviewApplications(job) && (
                    <Link to={`/recruiter/jobs/${job.id}/applicants`}
                      className="rounded-lg bg-accent-light text-primary px-3 py-2 hover:underline">
                      Applicants ({job.application_count})
                    </Link>
                  )}
                  {!['rejected', 'revoked'].includes(job.review_status) && (
                    <button onClick={() => toggle(job)} disabled={saving}
                      className="rounded-lg border border-border-default px-3 py-2 text-text-primary hover:text-primary disabled:opacity-50">
                      {job.is_active ? 'Pause' : 'Resume'}
                    </button>
                  )}
                </div>
              </div>
              <details className="mt-3">
                <summary className="cursor-pointer text-primary text-body-sm w-fit mb-2">View listing</summary>
                <ListingDetails job={job} />
              </details>
            </article>
          );
        })}
      </div>
      {visible.length > 0 && <p className="mt-3 text-body-sm text-text-muted">Showing {visible.length} of {filtered.length} listings</p>}
    </div>
  );
}
