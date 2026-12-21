import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { daysAgo } from '../../lib/utils';
import { listingStatus, canReviewApplications } from './listings';
import ListingDetails from './ListingDetails';
import { EmptyList, Filters, Glyph } from './Workspace';

const statuses = ['All', 'Open', 'Pending', 'Paused', 'Rejected', 'Revoked'];
const options = statuses.map(status => ({ key: status, text: status }));

export default function Listings({ jobs, reload, compact = false }) {
  const [params, setParams] = useSearchParams();
  const selected = params.get('status');
  const filter = !compact && statuses.includes(selected) ? selected : 'All';
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const query = search.trim().toLowerCase();
  const filtered = jobs.filter(job =>
    (filter === 'All' || listingStatus(job) === filter) &&
    [job.title, job.company, job.location].some(text => text?.toLowerCase().includes(query))
  );
  const visible = compact ? filtered.slice(0, 5) : filtered;

  function setFilter(next) {
    const updated = new URLSearchParams(params);
    if (next === 'All') updated.delete('status');
    else updated.set('status', next);
    setParams(updated, { replace: true });
  }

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
    <section className="hr-listings" aria-label="Job listings">
      {compact && (
        <div className="hr-between">
          <h2>Your listings</h2>
          <Link to="/recruiter/jobs" className="hr-link">Manage all jobs ({jobs.length}) <Glyph>arrow_forward</Glyph></Link>
        </div>
      )}
      <div className={compact ? 'hr-quick' : ''}>
        {compact && <p>Applications are available for approved jobs while company access is active.</p>}
        <Filters options={compact ? null : options} active={filter} onChange={setFilter} search={search}
          onSearch={setSearch} label="Search by job title or company" placeholder="Search jobs or companies" reload={reload} disabled={saving} />
      </div>
      <div className="hr-panel hr-list">
        {visible.length === 0 ? (
          <EmptyList icon={jobs.length ? 'search_off' : 'work_outline'}
            title={jobs.length ? 'No jobs match these filters.' : 'No jobs submitted yet.'}
            detail={!jobs.length && 'Once your company is verified, submit a listing for review.'}>
            {jobs.length > 0 && (
              <button className="hr-btn hr-small" onClick={() => { setSearch(''); setFilter('All'); }}>Clear filters</button>
            )}
          </EmptyList>
        ) : (
          <div className="hr-job-line hr-table-head" aria-hidden="true">
            <span>Role and company</span><span>Status</span><span>Submitted</span><span>Actions</span>
          </div>
        )}
        {visible.map(job => {
          const status = listingStatus(job);
          return (
            <article className="hr-job" key={job.id}>
              <div className="hr-job-line">
                <div className="hr-identity">
                  <h3><bdi>{job.title}</bdi></h3>
                  <p><bdi>{job.company}</bdi> · <bdi>{job.location}</bdi></p>
                </div>
                <div className="hr-job-status">
                  <span className="hr-status" data-status={status}>{status}</span>
                  {!job.is_active && status !== 'Paused' && <small>Also paused</small>}
                </div>
                <p className="hr-submitted"><span>Submitted </span>{daysAgo(job.created_at)}</p>
                <div className="hr-actions">
                  {job.can_resubmit && (
                    <Link to={`/post-job?resubmit=${encodeURIComponent(job.id)}`} className="hr-btn hr-small">
                      Edit and resubmit
                    </Link>
                  )}
                  {canReviewApplications(job) && (
                    <Link to={`/recruiter/jobs/${encodeURIComponent(job.id)}/applicants`} className="hr-btn hr-small">
                      Applicants ({job.application_count})
                    </Link>
                  )}
                  {!['rejected', 'revoked'].includes(job.review_status) && (
                    <button onClick={() => toggle(job)} disabled={saving} className="hr-btn hr-small hr-pause">
                      {job.is_active ? 'Pause' : 'Resume'}
                    </button>
                  )}
                </div>
              </div>
              {job.company_verified && !job.can_resubmit && ['rejected', 'revoked'].includes(job.review_status) && (
                <p className="hr-note">Submit revisions as a new listing to preserve existing applications.</p>
              )}
              {job.review_reason && (
                <p className="hr-feedback"><strong>Reviewer feedback</strong><br /><bdi>{job.review_reason}</bdi></p>
              )}
              <details className="hr-details">
                <summary><Glyph>expand_more</Glyph>View listing</summary>
                <div className="hr-detail-copy">
                  <p>{job.company_verified ? 'Company authority verified' : 'Company authority unverified'} · Listing {job.review_status}</p>
                  <ListingDetails job={job} />
                </div>
              </details>
            </article>
          );
        })}
      </div>
      {visible.length > 0 && (
        <div className="hr-list-foot">
          <span role="status">Showing {visible.length} of {filtered.length} listings</span>
          {!compact && <span>Only open jobs accept applications. Paused jobs stay paused after approval.</span>}
        </div>
      )}
    </section>
  );
}
