import { useState } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import toast from 'react-hot-toast';
import { api } from '../../lib/api';
import { daysAgo, formatDateTime } from '../../lib/utils';
import { listingStatus, canReviewApplications } from './listings';
import ListingDetails from './ListingDetails';
import { EmptyList, Filters, Glyph } from './Workspace';

const statuses = ['All', 'Open', 'Pending', 'Paused', 'Rejected', 'Revoked'];
const options = statuses.map(status => ({ key: status, text: status }));

export default function Listings({ jobs, reload, compact = false }) {
  const [params, setParams] = useSearchParams();
  const selected = params.get('status');
  const filter = statuses.includes(selected) ? selected : 'All';
  const { state } = useLocation();
  const [expanded, setExpanded] = useState(() => compact ? null : state?.submittedJob ?? null);
  const [search, setSearch] = useState('');
  const [saving, setSaving] = useState(false);
  const query = search.trim().toLowerCase();
  const filtered = jobs.filter(job =>
    (filter === 'All' || listingStatus(job) === filter) &&
    [job.title, job.company, job.location].some(text => text?.toLowerCase().includes(query))
  );
  const visible = compact ? filtered.slice(0, 5) : filtered;
  const counts = { All: jobs.length };
  for (const job of jobs) {
    const status = listingStatus(job);
    counts[status] = (counts[status] || 0) + 1;
  }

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
      <div className={compact ? 'hr-quick' : ''}>
        {compact && <h2>Job listings <span>{jobs.length}</span></h2>}
        <Filters options={compact ? null : options} active={filter} onChange={setFilter} search={search}
          onSearch={setSearch} label="Search by job title or company" placeholder="Search jobs" reload={reload} disabled={saving} />
        {compact && <select className="hr-select" aria-label="Filter job listings" value={filter} onChange={e => setFilter(e.target.value)}>
          {options.map(({ key }) => (
            <option key={key} value={key}>{key === 'All' ? 'All statuses' : key} ({counts[key] || 0})</option>
          ))}
        </select>}
        {compact && <Link to="/recruiter/jobs" className="hr-link">View all <Glyph>arrow_forward</Glyph></Link>}
      </div>
      <div className="hr-panel hr-list">
        {visible.length === 0 ? (
          <EmptyList icon={jobs.length ? 'search_off' : 'work_outline'}
            title={jobs.length ? 'No jobs match these filters.' : 'No jobs submitted yet.'}
            detail={!jobs.length && 'Each new listing needs a separate review before candidates can see it.'}>
            {jobs.length > 0 && (
              <button className="hr-btn hr-small" onClick={() => { setSearch(''); setFilter('All'); }}>Clear filters</button>
            )}
          </EmptyList>
        ) : (
          <div className="hr-job-line hr-table-head" aria-hidden="true">
            <span>Role and company</span><span>Status</span><span>Applicants</span><span>Submitted</span><span>Actions</span>
          </div>
        )}
        {visible.map(job => {
          const status = listingStatus(job);
          return (
            <article className="hr-job" key={job.id}>
              <div className="hr-job-line">
                <button className="hr-preview-link" onClick={() => setExpanded(expanded === job.id ? null : job.id)}
                  aria-expanded={expanded === job.id} aria-label={'View listing for ' + job.title}>
                  <span className="hr-job-icon"><Glyph>{
                    /design/i.test(job.title) ? 'draw' : /engineer|developer/i.test(job.title) ? 'code' :
                    /analyst|data/i.test(job.title) ? 'query_stats' : 'work_outline'
                  }</Glyph></span>
                  <span className="hr-identity">
                    <strong><bdi>{job.title}</bdi></strong>
                    <span><bdi>{job.company}</bdi> · <bdi>{job.location}</bdi></span>
                  </span>
                  <Glyph>expand_more</Glyph>
                </button>
                <div className="hr-job-status">
                  <span className="hr-status" data-status={status}>{status}</span>
                  {!job.is_active && status !== 'Paused' && <small>Also paused</small>}
                </div>
                <div className="hr-apps">
                  {canReviewApplications(job) ? (
                    <Link to={`/recruiter/jobs/${encodeURIComponent(job.id)}/applicants`}
                      aria-label={`Applicants (${job.application_count})`}>
                      <Glyph>group</Glyph>{job.application_count} <span>{job.application_count === 1 ? 'applicant' : 'applicants'}</span><Glyph>north_east</Glyph>
                    </Link>
                  ) : <span aria-label="Unavailable">—</span>}
                </div>
                <p className="hr-submitted" title={formatDateTime(job.created_at)}><span>Submitted </span>{daysAgo(job.created_at)}</p>
                <div className="hr-actions">
                  {!job.can_resubmit && ['rejected', 'revoked'].includes(job.review_status) && (
                    <button className="hr-link" onClick={() => setExpanded(expanded === job.id ? null : job.id)}>
                      {expanded === job.id ? 'Hide details' : 'Details'}
                    </button>
                  )}
                  {job.can_resubmit && (
                    <Link to={`/post-job?resubmit=${encodeURIComponent(job.id)}`} className="hr-btn hr-small">
                      Edit and resubmit
                    </Link>
                  )}
                  {!['rejected', 'revoked'].includes(job.review_status) && (
                    <button onClick={() => toggle(job)} disabled={saving} className="hr-btn hr-small hr-pause">
                      <Glyph>{job.is_active ? 'pause' : 'play_arrow'}</Glyph>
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
              {expanded === job.id && (
                <div className="hr-detail-copy">
                  <p>{job.company_verified ? 'Company authority verified' : 'Company authority unverified'} · Listing {job.review_status}</p>
                  <ListingDetails job={job} />
                </div>
              )}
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
