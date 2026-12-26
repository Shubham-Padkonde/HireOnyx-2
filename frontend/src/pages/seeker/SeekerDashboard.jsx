import MoreRecords from '../../components/MoreRecords';
import useListPages from '../../lib/useListPages';
import { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { api } from '../../lib/api';
import { daysAgo, formatDateTime, formatSalary } from '../../lib/utils';
import StatusBadge from '../../components/applications/StatusBadge';
import CompanyMark from '../../components/jobs/CompanyMark';
import ResumeUpload from '../../components/ai/ResumeUpload';
import Footer from '../../components/layout/Footer';
import SubmissionDialog from './SubmissionDialog';
import '../../styles/application.css';

const stages = { applied: 'Applied', reviewing: 'In review', selected: 'Selected', rejected: 'Rejected' };

function focusNotice(node) {
  node?.focus();
}

function BrowseJobs() {
  return (
    <Link to="/jobs" className="ap-btn ap-btn-primary">
      Browse jobs <span aria-hidden="true" className="material-symbols-outlined">arrow_forward</span>
    </Link>
  );
}

function EmptyInbox({ refresh }) {
  return (
    <div className="ap-state">
      <svg viewBox="0 0 140 104" width="140" height="104" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round">
        <path d="M15 87h110M28 87V57l13-13h58l13 13v30" fill="var(--c-s2)" />
        <g transform="rotate(-12 67 55)">
          <rect x="43" y="14" width="50" height="60" rx="4" fill="var(--c-surface)" />
          <path d="M52 26h14" stroke="var(--signal)" strokeWidth="4" />
          <path d="M52 35h32m-32 6h32m-32 6h18" />
        </g>
        <path d="M28 57h24l6 10h24l6-10h24v27q0 3-3 3H31q-3 0-3-3Z" fill="var(--c-surface)" />
        <path d="M60 75h20v4H60Z" fill="var(--signal)" />
        <path d="M99 15l5-6m1 13 9-2M27 32l-7-4" stroke="var(--signal)" strokeWidth="2.5" />
      </svg>
      <h2>No applications yet</h2>
      <p>Track each application here and review a copy of what you sent.</p>
      <div className="ap-empty-actions">
        <BrowseJobs />
        {refresh}
      </div>
    </div>
  );
}

function ApplicationRow({ application, onWithdraw }) {
  const { jobs: job, applied_at: date, status, job_id: id } = application;
  const company = job?.company || 'Company unavailable';
  const title = job?.title || 'Role unavailable';
  const pay = job?.available && formatSalary(job.salary_min, job.salary_max);
  const Title = job?.available ? Link : 'span';

  return (
    <li className="ap-row">
      <div className="ap-role">
        <CompanyMark name={company} />
        <div className="min-w-0">
          <Title to={job?.available ? '/jobs/' + id : undefined} className="ap-title">{title}</Title>
          <p>{company}{job?.location && <span className="ap-inline-place"> · {job.location}</span>}</p>
          {pay && <p>{pay}</p>}
          {!job?.available && <p>Listing unavailable</p>}
        </div>
      </div>
      <span className="ap-place">{job?.location || '—'}</span>
      <StatusBadge status={status} />
      <time dateTime={date} title={formatDateTime(date)}>
        <span className="ap-date-label">Applied </span>{daysAgo(date)}
      </time>
      <SubmissionDialog application={application} onWithdraw={onWithdraw} />
    </li>
  );
}

function Inbox({ applications, onWithdraw, loading, onRefresh }) {
  const [query, setQuery] = useState('');
  const [stage, setStage] = useState('');
  const refresh = (
    <button type="button" className="ap-btn ap-refresh" aria-label="Refresh" title="Refresh applications"
      onClick={onRefresh} disabled={loading}>
      <span aria-hidden="true" className="material-symbols-outlined">refresh</span>
    </button>
  );
  if (!applications.length) return <EmptyInbox refresh={refresh} />;
  const search = query.trim().toLowerCase();
  const visible = applications.filter(({ status, jobs }) =>
    (!stage || stage === status) &&
    (!search || [jobs?.title, jobs?.company, jobs?.location].some(value => value?.toLowerCase().includes(search)))
  );

  return (
    <>
      <div className="ap-tools">
        <label className="ap-search">
          <span aria-hidden="true" className="material-symbols-outlined">search</span>
          <input type="search" placeholder="Search" aria-label="Search by job, company or location"
            maxLength={160} value={query} onChange={event => setQuery(event.target.value)} />
        </label>
        <label className="ap-filter">
          <select aria-label="Filter by status" value={stage} onChange={event => setStage(event.target.value)}>
            <option value="">All statuses</option>
            {Object.entries(stages).map(([key, name]) => (
              <option key={key} value={key}>{name} ({applications.filter(item => item.status === key).length})</option>
            ))}
          </select>
          <span aria-hidden="true" className="material-symbols-outlined">expand_more</span>
        </label>
        {refresh}
      </div>
      <p className="sr-only" role="status">{visible.length} results</p>
      {visible.length > 0 ? (
        <>
          <div className="ap-row ap-head" aria-hidden="true">
            <span>Role &amp; company</span>
            <span className="ap-place">Location</span>
            <span>Status</span>
            <span>Applied</span>
          </div>
          <ul aria-label="Applications">
            {visible.map(application => (
              <ApplicationRow key={application.id} application={application} onWithdraw={onWithdraw} />
            ))}
          </ul>
        </>
      ) : (
        <div className="ap-state">
          <h2>No matching applications</h2>
          <button type="button" className="ap-btn" onClick={() => { setStage(''); setQuery(''); }}>Clear filters</button>
        </div>
      )}
    </>
  );
}

export default function SeekerDashboard() {
  const { profile } = useAuth();
  const [batch, setBatch] = useState(null);
  const { records, more } = useListPages(batch, 'applications', api.applications.mine);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [withdrawn, setWithdrawn] = useState(null);
  const [removed, setRemoved] = useState(new Set());
  const apps = records.filter(app => !removed.has(app.id));

  function handleWithdraw(id) {
    // Ignore old snapshots returned by a refresh started before withdrawal.
    setRemoved(ids => new Set([...ids, id]));
    if (more) refresh();
    setWithdrawn(id);
  }

  function refresh() {
    setError('');
    setLoading(true);
    setAttempt(n => n + 1);
  }

  useEffect(() => {
    let cancelled = false;
    api.applications.mine()
      .then(data => {
        if (!cancelled) setBatch(data);
      })
      .catch(err => { if (!cancelled) setError(err.message || 'Could not load applications.'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [attempt]);

  const reviewCount = apps.filter(a => a.status === 'reviewing').length;
  const selectedCount = apps.filter(a => a.status === 'selected').length;

  return (
    <div className="ap-page">
      <div className="ap-dashboard hx-wrap">
        <header className="ap-page-heading">
          <h1>My Applications</h1>
          {apps.length > 0 && (
            <p className="ap-counts">
              <span><strong>{apps.length}</strong> {more ? 'loaded' : 'total'}</span>
              <span><strong>{reviewCount}</strong> in review</span>
              <span><strong>{selectedCount}</strong> selected</span>
            </p>
          )}
          {apps.length > 0 && <BrowseJobs />}
        </header>
        {profile.email_verified !== true && (
          <aside className="ap-verify">
            <p>Confirm your email to compare skills, apply for jobs, report a listing and receive status updates.</p>
            <Link to="/verify-email" className="ap-btn">Verify email</Link>
          </aside>
        )}
        <div className={profile.email_verified === true ? 'ap-layout' : undefined}>
          <div className="min-w-0">
            {withdrawn && (
              <p key={withdrawn} role="status" tabIndex={-1} ref={focusNotice} className="ap-withdrawn">
                Application withdrawn. Your submission has been deleted.
              </p>
            )}
            <div className="ap-inbox">
              {batch !== null ? (
                <>
                  <span className="sr-only" role="status">
                    {loading ? 'Refreshing applications…' : attempt > 0 && !error ? 'Applications refreshed.' : ''}
                  </span>
                  {error && <p className="ap-refresh-error" role="alert">Showing previous results. {error}</p>}
                  <MoreRecords more={more} label="applications" buttonClass="ap-btn" disabled={loading} />
                  <Inbox applications={apps} onWithdraw={handleWithdraw} loading={loading} onRefresh={refresh} />
                </>
              ) : loading ? (
                <div role="status">
                  <span className="sr-only">Loading applications…</span>
                  {[1, 2, 3, 4].map(i => <div key={i} className="ap-loading" />)}
                </div>
              ) : (
                <div className="ap-state">
                  <p role="alert">{error}</p>
                  <button type="button" className="ap-btn" onClick={refresh}>Try again</button>
                </div>
              )}
            </div>
          </div>
          {profile.email_verified === true && <ResumeUpload />}
        </div>
      </div>
      <Footer />
    </div>
  );
}
