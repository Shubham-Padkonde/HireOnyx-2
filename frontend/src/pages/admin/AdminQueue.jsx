import { useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { formatDate, formatDateTime } from '../../lib/utils';
import ReverificationDate from '../../components/auth/ReverificationDate';
import { companyStatus } from '../recruiter/onboarding';
import Icon from './Icon';

const filters = {
  recruiters: ['pending', 'approved', 'inactive', 'rejected', 'revoked', 'awaiting email', 'no request', 'disabled'],
  jobs: ['pending', 'approved', 'rejected', 'revoked', 'paused', 'public'],
  reports: ['pending', 'dismissed', 'revoked'],
  history: ['companies', 'jobs', 'reports', 'accounts', 'security'],
};
const eventNames = {
  company_verified: 'Recruiter approved', company_rejected: 'Company request rejected', company_revoked: 'Company access revoked',
  job_approved: 'Job approved', job_rejected: 'Job rejected', job_revoked: 'Job approval revoked',
  report_dismissed: 'Report dismissed', report_revoked: 'Reported job removed',
  disabled: 'Account disabled', enabled: 'Account restored',
  unlocked: 'Admin unlocked', locked: 'Admin locked', login_failed: 'Admin sign-in failed', rate_limited: 'Admin attempt limit reached',
};
const categories = {
  fee_request: 'Payment request', fraud: 'Suspected fraud', inappropriate: 'Inappropriate content', other: 'Other concern',
};
const labels = {
  recruiters: 'Name, email or company',
  jobs: 'Title, company or recruiter',
  reports: 'Role, company or ID',
  history: 'Action, name or ID',
};
const emptyDetail = {
  recruiters: 'New recruiter accounts appear here. Open a company request to check hiring authority.',
  jobs: 'Submitted jobs appear here for review. Candidates can only see approved, active listings.',
  reports: 'Reports appear here when someone flags a listing for review.',
  history: 'Review decisions, account changes and admin sign-ins appear here.',
};
const button = 'ops-btn';
const reviewButton = 'ops-btn ops-primary';
const size = 12;

function Badge({ status }) {
  const glyph = {
    approved: 'check_circle', pending: 'schedule', inactive: 'schedule', disabled: 'block',
    rejected: 'cancel', revoked: 'block', dismissed: 'task_alt', reviewer: 'verified_user',
  };
  return (
    <span className="ops-status" data-state={status}><Icon name={glyph[status] || 'info'} />{status}</span>
  );
}

function matchesFilter(page, item, filter) {
  if (!filter) return true;
  if (page === 'recruiters') {
    if (filter === 'disabled') return Boolean(item.disabled_at);
    if (filter === 'awaiting email') return !item.email_verified;
    if (filter === 'no request') return !item.memberships.length;
    return item.memberships.some(m => companyStatus(m) === filter);
  }
  if (page === 'jobs') {
    if (filter === 'paused') return !item.is_active;
    if (filter === 'public') return item.is_active && item.company_verified && item.review_status === 'approved';
    return item.review_status === filter;
  }
  if (page === 'reports') return item.status === filter;
  if (filter === 'reports') return item.action.startsWith('report_');
  if (filter === 'accounts') return Boolean(item.user_id);
  if (filter === 'security') return Boolean(item.actor_id && !item.user_id);
  return filter === 'jobs' ? item.action.startsWith('job_') : item.action.startsWith('company_');
}

function matchesSearch(page, item, query) {
  if (!query) return true;
  const matches = (...values) => values.some(value => String(value ?? '').toLowerCase().includes(query));
  if (page === 'recruiters') return matches(item.full_name, item.email, item.id, ...item.memberships.map(m => m.company));
  if (page === 'jobs') return matches(item.title, item.company, item.recruiter_name, item.recruiter_email, item.id);
  if (page === 'reports') return matches(item.job.title, item.job.company, item.job.id, categories[item.category], item.id);
  return matches(eventNames[item.action], item.company, item.job_title, item.reviewer_name, item.recruiter_name,
    item.reviewer_id, item.recruiter_id, item.actor_id, item.user_id, item.membership_id, item.job_id, item.report_id);
}

function filterCompanies(recruiter, filter, query) {
  const matchAccount = matchesSearch('recruiters', { ...recruiter, memberships: [] }, query);
  const byStatus = ['pending', 'approved', 'inactive', 'rejected', 'revoked'].includes(filter);
  const memberships = recruiter.memberships.filter(m =>
    (!byStatus || companyStatus(m) === filter) && (matchAccount || m.company.toLowerCase().includes(query))
  );
  if (recruiter.memberships.length && !memberships.length) return [];
  return [{ ...recruiter, memberships }];
}

function RecruiterCard({ recruiter, open, own }) {
  const initials = recruiter.full_name.trim().split(/\s+/).slice(0, 2).map(n => Array.from(n)[0]).join('');
  return (
    <article className="ops-person">
      <div className="ops-person-head">
        <span className="ops-monogram" aria-hidden="true">{initials}</span>
        <div>
          <div className="ops-row">
            <h2><bdi>{recruiter.full_name}</bdi></h2>
            {recruiter.disabled_at && <Badge status="disabled" />}
            {recruiter.is_reviewer && <Badge status="reviewer" />}
          </div>
          <bdi>{recruiter.email}</bdi>
        </div>
        <div className="ops-mail">
          <span><Icon name={recruiter.email_verified ? 'mark_email_read' : 'mail'} />
            {recruiter.email_verified ? 'Email confirmed' : 'Awaiting email confirmation'}
          </span>
          <span>Joined {formatDate(recruiter.created_at)}</span>
        </div>
        {!own && recruiter.is_reviewer === false && recruiter.can_review === true && (
          <button type="button" onClick={() => open({ type: 'account', recruiter })} className="ops-quiet">
            {recruiter.disabled_at ? 'Restore account' : 'Disable account'}
          </button>
        )}
      </div>
      {own && <p className="ops-hint">Another reviewer must handle your company requests.</p>}
      {!own && !recruiter.is_reviewer && !recruiter.can_review && <p className="ops-hint">Another reviewer must handle account access.</p>}
      {!recruiter.memberships.length && <p className="ops-hint">No company request yet.</p>}
      {recruiter.memberships.map(item => (
        <div key={item.membership_id} className="ops-membership">
          <Icon name="subdirectory_arrow_right" />
          <div>
            <h3><bdi>{item.company}</bdi></h3>
            {item.position && <p><bdi>{item.position}</bdi></p>}
            {item.submitted_at && <p>Requested {formatDate(item.submitted_at)}</p>}
            <ReverificationDate membership={item} />
            {companyStatus(item) === 'inactive' && <p>Recruiter must reapply for company access.</p>}
            {item.review_reason && <p>Decision reason · <bdi>{item.review_reason}</bdi></p>}
          </div>
          <Badge status={companyStatus(item)} />
          {!own && (item.can_review === true ? (
            <button type="button" className={item.review_status === 'pending' ? reviewButton : button}
              onClick={() => open({ type: 'company', item, recruiter })}>
              {item.review_status === 'pending' ? 'Review company' : 'View company'}
            </button>
          ) : <p>Another reviewer must handle this company.</p>)}
        </div>
      ))}
    </article>
  );
}

function JobCard({ job, open, own }) {
  const publicJob = job.review_status === 'approved' && job.company_verified && job.is_active;
  return (
    <article className="ops-record">
      <div>
        <h2><bdi>{job.title}</bdi></h2>
        <p><bdi>{job.company}</bdi> · <bdi>{job.recruiter_name}</bdi></p>
        {!job.company_verified && <p className="ops-hint">Recruiter approval required</p>}
        {job.review_reason && <p>Decision reason · <bdi>{job.review_reason}</bdi></p>}
      </div>
      <div className="ops-date">
        <p>Submitted {formatDate(job.created_at)}</p>
        <span>{publicJob ? 'Public' : job.is_active ? 'Hidden' : 'Paused'}</span>
      </div>
      <Badge status={job.review_status} />
      {own || job.can_review !== true ? <p>Another reviewer must handle {own ? 'your' : 'this'} listing.</p> : (
        <button type="button" className={job.review_status === 'pending' ? reviewButton : button}
          onClick={() => open({ type: 'job', item: job })}>
          {job.review_status === 'pending' ? 'Review job' : 'View job'}
        </button>
      )}
    </article>
  );
}

function ReportCard({ report, open }) {
  const pending = report.status === 'pending';
  const category = categories[report.category] || categories.other;
  return (
    <article className="ops-record">
      <div>
        <h2><bdi>{report.job.title}</bdi></h2>
        <p><bdi>{report.job.company}</bdi> · {category}</p>
      </div>
      <div className="ops-date">
        <p>Reported {formatDate(report.created_at)}</p>
        {report.reviewed_at && <p>Reviewed {formatDate(report.reviewed_at)}</p>}
      </div>
      <Badge status={report.status} />
      {pending && report.can_review !== true ? <p>Another reviewer must handle this report.</p> : (
        <button type="button" className={pending ? reviewButton : button}
          onClick={() => open({ type: 'report', item: report, category })}>
          {pending ? 'Review report' : 'View report'}
        </button>
      )}
    </article>
  );
}

function HistoryEntry({ event }) {
  const security = event.actor_id && !event.user_id;
  const subject = Object.entries({
    title: event.job_title, company: event.company, recruiter: event.recruiter_name || event.user_id,
  }).filter(([, value]) => value);
  return (
    <article className="ops-event">
      <Icon name={security ? 'shield' : event.user_id ? 'person' : event.report_id ? 'flag' : event.job_id ? 'work' : 'domain'} />
      <div>
        <div className="ops-row">
          <h2>{eventNames[event.action] || event.action}</h2>
          <time dateTime={event.created_at}>{formatDateTime(event.created_at, { seconds: true })}</time>
        </div>
        {subject.length > 0 && <p>{subject.map(([field, value], i) => <span key={field}>{i > 0 && ' · '}<bdi>{value}</bdi></span>)}</p>}
        <p>{security ? 'Reviewer' : 'Reviewed by'} <bdi>{event.reviewer_name || event.actor_id || event.reviewer_id || 'Unknown'}</bdi></p>
        <details>
          <summary>Event details</summary>
          <div>
            {event.reason && <p><bdi>{event.reason}</bdi></p>}
            <p>Reviewer ID · {event.actor_id || event.reviewer_id}</p>
            {(event.user_id || event.recruiter_id) && <p>Account ID · {event.user_id || event.recruiter_id}</p>}
            {event.authority_verified && <p>Hiring authority confirmed</p>}
            {event.mailbox_verified && <p>Work mailbox confirmed</p>}
            {event.membership_id && <p>Company request ID · {event.membership_id}</p>}
            {event.job_id && <p>Job ID · {event.job_id}</p>}
            {event.report_id && <p>Report ID · {event.report_id}</p>}
          </div>
        </details>
      </div>
    </article>
  );
}

export default function AdminQueue({ page, items, open, search, setSearch, index, setIndex }) {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const searchBox = useRef(null);
  const results = useRef(null);
  const filter = filters[page].includes(params.get('status')) ? params.get('status') : '';
  const query = search.trim().toLowerCase();
  const matches = items.filter(item => matchesFilter(page, item, filter) && matchesSearch(page, item, query));
  const filtered = page === 'recruiters' ? matches.flatMap(item => filterCompanies(item, filter, query)) : matches;
  const last = Math.max(0, Math.ceil(filtered.length / size) - 1);
  const current = Math.min(index, last);
  const start = current * size;
  const visible = filtered.slice(start, start + size);
  const range = visible.length === 1 ? String(start + 1) : `${start + 1}–${start + visible.length}`;

  function changePage(next) {
    setIndex(next);
    results.current?.focus();
  }

  function setFilter(value) {
    setParams(value ? { status: value } : {}, { replace: true });
    setIndex(0);
  }

  return (
    <>
      <div className="ops-filters">
        <label>
          <Icon name="search" />
          <input ref={searchBox} type="search" autoComplete="off" placeholder={labels[page]} aria-label={'Search ' + page}
            onKeyDown={event => {
              if (event.key === 'Escape' && !event.nativeEvent.isComposing && search) {
                event.preventDefault();
                setSearch('');
                setIndex(0);
              }
            }}
            value={search} onChange={event => { setSearch(event.target.value); setIndex(0); }} />
        </label>
        <label>
          <Icon name="filter_list" />
          <select aria-label="Filter records" value={filter} onChange={event => setFilter(event.target.value)}>
            <option value="">All records</option>
            {filters[page].map(value => (
              <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>
            ))}
          </select>
          <Icon name="expand_more" />
        </label>
      </div>
      <div className="ops-count">
        <p ref={results} tabIndex={-1} aria-live="polite">
          {last > 0 && range + ' of '}
          {filtered.length} {filtered.length === 1 ? 'record' : 'records'}
        </p>
        {(filter || search) && <button type="button" onClick={() => { setSearch(''); setFilter(''); searchBox.current?.focus(); }}>
          <Icon name="close" />Clear filters
        </button>}
      </div>
      <div className="ops-panel ops-list">
        {!visible.length && <div className="ops-empty">
          <Icon name={items.length ? 'search_off' : 'inbox'} />
          <h2>{items.length ? 'No records match these filters.' : 'No records yet.'}</h2>
          <p>{items.length ? 'Try a different search or clear the filters.' : emptyDetail[page]}</p>
        </div>}
        {visible.map(item => {
          if (page === 'recruiters') return <RecruiterCard key={item.id} recruiter={item} open={open} own={item.id === profile.id} />;
          if (page === 'jobs') return <JobCard key={item.id} job={item} open={open} own={item.recruiter_id === profile.id} />;
          if (page === 'reports') return <ReportCard key={item.id} report={item} open={open} />;
          return <HistoryEntry key={item.action + item.id} event={item} />;
        })}
      </div>
      {last > 0 && (
        <nav aria-label="Result pages" className="ops-pager">
          <button type="button" disabled={current === 0} onClick={() => changePage(current - 1)} className={button}>Previous</button>
          <span aria-live="polite">Page {current + 1} of {last + 1}</span>
          <button type="button" disabled={current === last} onClick={() => changePage(current + 1)} className={button}>Next</button>
        </nav>
      )}
    </>
  );
}
