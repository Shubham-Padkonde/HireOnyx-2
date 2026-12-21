import { Link } from 'react-router-dom';
import { formatSalary } from '../../lib/utils';
import JobTypeBadge from './JobTypeBadge';
import MatchBadge from '../ai/MatchBadge';

export default function JobCard({ job, compare, matching, match }) {
  const initial = job.company?.[0]?.toUpperCase() || '?';
  const salary = formatSalary(job.salary_min, job.salary_max);
  const avatar = initial.charCodeAt(0) % 2 === 0
    ? 'bg-accent-light text-primary' : 'bg-surface-container-high text-text-secondary';

  return (
    <Link to={`/jobs/${job.id}`}
      className="flex items-center px-4 gap-3 min-h-[64px] py-3 hover:bg-surface-container-low transition-colors group lg:grid lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)_1fr_1fr_1.3fr] lg:px-6 lg:gap-4">
      <div className="flex items-center gap-3 flex-1 min-w-0">
        <div aria-hidden="true" className={`hidden sm:flex w-8 h-8 items-center justify-center font-bold text-sm rounded-lg border border-border-default flex-shrink-0 ${avatar}`}>
          {initial}
        </div>
        <div className="min-w-0">
          <div className="font-medium text-[14px] text-text-primary group-hover:text-primary transition-colors truncate">{job.title}</div>
          <div className="text-[12px] text-text-secondary truncate">
            {job.company}<span className="lg:hidden"> · {job.location}</span>
          </div>
          {salary && <div className="lg:hidden text-[12px] text-text-secondary">{salary}</div>}
        </div>
      </div>
      <div className="hidden lg:flex min-w-0 items-center gap-1 text-body-sm text-text-secondary">
        <span className="material-symbols-outlined text-[14px] text-text-muted" aria-hidden="true">location_on</span>
        <span className="truncate">{job.location}</span>
      </div>
      <div className="hidden lg:block"><JobTypeBadge type={job.type} /></div>
      <div className="hidden lg:block font-mono text-[13px] text-text-primary">{salary || '—'}</div>
      <div className="flex items-center justify-end gap-1 flex-shrink-0 max-w-[45%] lg:max-w-none">
        {compare && <MatchBadge match={match} loading={matching} />}
        <span className="material-symbols-outlined text-text-muted group-hover:text-primary text-[16px]" aria-hidden="true">chevron_right</span>
      </div>
    </Link>
  );
}
