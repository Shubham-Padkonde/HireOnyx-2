import { useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { formatDate } from '../../lib/utils';

const filters = {
  recruiters: ['pending', 'approved', 'rejected', 'revoked', 'awaiting email', 'no request', 'disabled'],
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
  reports: 'Title, company, category or ID',
  history: 'Action, name or ID',
};
const button = 'rounded-lg text-body-sm font-semibold px-3 py-2 min-h-10 border border-border-strong hover:bg-surface-container-low disabled:opacity-50';
const reviewButton = 'rounded-lg text-body-sm font-semibold px-3 py-2 min-h-10 bg-primary-container hover:bg-accent-hover text-white';
const field = 'px-3 py-2 h-11 bg-surface-card text-text-primary rounded-lg border border-border-strong min-w-0';
const article = 'bg-surface-card rounded-xl border border-border-default p-4 sm:p-5 text-body-sm text-text-secondary';
const size = 12;

function Badge({ status }) {
  const tone = {
    approved: 'score-high', public: 'score-high', pending: 'score-low', disabled: 'bg-error-container text-on-error-container',
    rejected: 'bg-error-container text-on-error-container', revoked: 'bg-error-container text-on-error-container',
  };
  return (
    <span className={'rounded-md py-1 px-2 text-xs font-semibold capitalize ' + (tone[status] || 'score-none')}>{status}</span>
  );
}

function matchesFilter(page, item, filter) {
  if (!filter) return true;
  if (page === 'recruiters') {
    if (filter === 'disabled') return Boolean(item.disabled_at);
    if (filter === 'awaiting email') return !item.email_verified;
    if (filter === 'no request') return !item.memberships.length;
    return item.memberships.some(m => m.review_status === filter);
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
  const byStatus = ['pending', 'approved', 'rejected', 'revoked'].includes(filter);
  const memberships = recruiter.memberships.filter(m =>
    (!byStatus || m.review_status === filter) && (matchAccount || m.company.toLowerCase().includes(query))
  );
  if (recruiter.memberships.length && !memberships.length) return [];
  return [{ ...recruiter, memberships }];
}

function RecruiterCard({ recruiter, open, own }) {
  return (
    <article className={article}>
      <div className="flex justify-between items-start gap-3 flex-wrap">
        <div>
          <h2 className="font-semibold text-base text-text-primary"><bdi>{recruiter.full_name}</bdi></h2>
          <p className="my-1"><bdi>{recruiter.email}</bdi></p>
          <p>Joined {formatDate(recruiter.created_at)} · {recruiter.email_verified ? 'Email confirmed' : 'Awaiting email confirmation'}</p>
        </div>
        <div className="flex gap-2 items-center flex-wrap">
          {recruiter.disabled_at && <Badge status="disabled" />}
          {recruiter.is_reviewer && <Badge status="reviewer" />}
          {!own && recruiter.is_reviewer === false && recruiter.can_review === true && (
            <button type="button" onClick={() => open({ type: 'account', recruiter })} className={button}>
              {recruiter.disabled_at ? 'Restore account' : 'Disable account'}
            </button>
          )}
        </div>
      </div>
      {own && <p className="mt-3">Another reviewer must handle your company requests.</p>}
      {!own && !recruiter.is_reviewer && !recruiter.can_review && <p className="mt-3">Another reviewer must handle account access.</p>}
      {!recruiter.memberships.length && <p className="mt-3 border-t border-border-default pt-3">No company request yet.</p>}
      {recruiter.memberships.map(item => (
        <div key={item.membership_id} className="pt-3 mt-3 border-t border-border-default flex flex-wrap items-center justify-between gap-3">
          <div className="flex-1 basis-56 space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <h3 className="text-text-primary text-body-base font-semibold"><bdi>{item.company}</bdi></h3>
              <Badge status={item.review_status} />
            </div>
            {item.position && <p><bdi>{item.position}</bdi></p>}
            {item.submitted_at && <p>Requested {formatDate(item.submitted_at)}</p>}
            {item.review_reason && <p>Decision reason · <bdi>{item.review_reason}</bdi></p>}
          </div>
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
    <article className={article}>
      <div className="flex gap-4 flex-wrap items-center justify-between">
        <div className="flex-1 basis-64">
          <div className="flex gap-2 items-center flex-wrap">
            <h2 className="font-semibold text-base text-text-primary"><bdi>{job.title}</bdi></h2>
            <Badge status={job.review_status} />
          </div>
          <p className="my-1"><bdi>{job.company}</bdi> · <bdi>{job.recruiter_name}</bdi></p>
          <p>Submitted {formatDate(job.created_at)} · {publicJob ? 'Public' : job.is_active ? 'Hidden' : 'Paused'}</p>
          {!job.company_verified && <p className="mt-2 text-error">Recruiter approval required</p>}
          {job.review_reason && <p className="mt-2">Decision reason · <bdi>{job.review_reason}</bdi></p>}
        </div>
        {own || job.can_review !== true ? <p>Another reviewer must handle {own ? 'your' : 'this'} listing.</p> : (
          <button type="button" className={job.review_status === 'pending' ? reviewButton : button}
            onClick={() => open({ type: 'job', item: job })}>
            {job.review_status === 'pending' ? 'Review job' : 'View job'}
          </button>
        )}
      </div>
    </article>
  );
}

function ReportCard({ report, open }) {
  const pending = report.status === 'pending';
  const category = categories[report.category] || categories.other;
  return (
    <article className={article}>
      <div className="flex gap-4 flex-wrap items-center justify-between">
        <div className="flex-1 basis-64">
          <div className="flex gap-2 items-center flex-wrap">
            <h2 className="font-semibold text-base text-text-primary"><bdi>{report.job.title}</bdi></h2>
            <Badge status={report.status} />
          </div>
          <p className="my-1"><bdi>{report.job.company}</bdi> · {category}</p>
          <p>Reported {formatDate(report.created_at)}{report.reviewed_at && ' · Reviewed ' + formatDate(report.reviewed_at)}</p>
        </div>
        {pending && report.can_review !== true ? <p>Another reviewer must handle this report.</p> : (
          <button type="button" className={pending ? reviewButton : button}
            onClick={() => open({ type: 'report', item: report, category })}>
            {pending ? 'Review report' : 'View report'}
          </button>
        )}
      </div>
    </article>
  );
}

function HistoryEntry({ event }) {
  const security = event.actor_id && !event.user_id;
  const subject = [event.job_title, event.company, event.recruiter_name || event.user_id].filter(Boolean);
  return (
    <article className={article}>
      <div className="flex justify-between gap-2 flex-wrap">
        <h2 className="font-semibold text-body-base text-text-primary">{eventNames[event.action] || event.action}</h2>
        <time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString()}</time>
      </div>
      <p className="mt-2">{subject.map((value, i) => <span key={i}>{i > 0 && ' · '}<bdi>{value}</bdi></span>)}</p>
      <p className="mt-1">{security ? 'Reviewer' : 'Reviewed by'} <bdi>{event.reviewer_name || event.actor_id || event.reviewer_id}</bdi></p>
      <details className="mt-3">
        <summary className="text-primary cursor-pointer w-fit font-semibold">Event details</summary>
        <div className="mt-3 space-y-2">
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
    </article>
  );
}

export default function AdminQueue({ page, items, open, search, setSearch, index, setIndex }) {
  const { profile } = useAuth();
  const [params, setParams] = useSearchParams();
  const filter = filters[page].includes(params.get('status')) ? params.get('status') : '';
  const query = search.trim().toLowerCase();
  const matches = items.filter(item => matchesFilter(page, item, filter) && matchesSearch(page, item, query));
  const filtered = page === 'recruiters' ? matches.flatMap(item => filterCompanies(item, filter, query)) : matches;
  const last = Math.max(0, Math.ceil(filtered.length / size) - 1);
  const current = Math.min(index, last);
  const visible = filtered.slice(current * size, (current + 1) * size);

  function setFilter(value) {
    setParams(value ? { status: value } : {}, { replace: true });
    setIndex(0);
  }

  return (
    <div className="space-y-3">
      <div className="grid sm:grid-cols-[1fr_12rem] gap-3 text-body-base">
        <input className={field} type="search" autoComplete="off" placeholder={labels[page]} aria-label={'Search ' + page}
          value={search} onChange={event => { setSearch(event.target.value); setIndex(0); }} />
        <select className={field} aria-label="Filter records" value={filter} onChange={event => setFilter(event.target.value)}>
          <option value="">All records</option>
          {filters[page].map(value => (
            <option key={value} value={value}>{value[0].toUpperCase() + value.slice(1)}</option>
          ))}
        </select>
      </div>
      <div className="flex items-center justify-between gap-3 text-body-sm text-text-secondary">
        <p aria-live="polite">{filtered.length} {filtered.length === 1 ? 'record' : 'records'}</p>
        {(filter || search) && <button className="text-primary font-semibold underline" onClick={() => { setSearch(''); setFilter(''); }}>Clear filters</button>}
      </div>
      {visible.length === 0 && <p className={article}>{items.length ? 'No records match these filters.' : 'No records yet.'}</p>}
      {visible.map(item => {
        if (page === 'recruiters') return <RecruiterCard key={item.id} recruiter={item} open={open} own={item.id === profile.id} />;
        if (page === 'jobs') return <JobCard key={item.id} job={item} open={open} own={item.recruiter_id === profile.id} />;
        if (page === 'reports') return <ReportCard key={item.id} report={item} open={open} />;
        return <HistoryEntry key={item.action + item.id} event={item} />;
      })}
      {last > 0 && (
        <nav aria-label="Result pages" className="flex justify-center items-center gap-3 text-body-sm">
          <button disabled={current === 0} onClick={() => setIndex(current - 1)} className={button}>Previous</button>
          <span aria-live="polite">Page {current + 1} of {last + 1}</span>
          <button disabled={current === last} onClick={() => setIndex(current + 1)} className={button}>Next</button>
        </nav>
      )}
    </div>
  );
}
