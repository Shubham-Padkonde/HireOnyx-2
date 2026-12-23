import { Link, useLocation } from 'react-router-dom';
import { ArrowUpRight, MapPin } from 'lucide-react';
import { formatSalary, formatType, daysAgo } from '../../lib/utils';
import MatchBadge from '../ai/MatchBadge';
import CompanyMark from './CompanyMark';
import SaveJob from './SaveJob';

export default function JobCard({ job, compare, matching, match, onSave }) {
  const route = useLocation();
  const salary = formatSalary(job.salary_min, job.salary_max);
  const type = formatType(job.type, job.location);
  return (
    <article className="summit-card">
      <div className="summit-employer">
        <CompanyMark name={job.company} />
        <div><strong>{job.company}</strong>{job.created_at && <span>{daysAgo(job.created_at)}</span>}</div>
        {typeof job.saved === 'boolean' &&
          <SaveJob key={job.id + String(job.saved)} compact job={job} onChange={onSave} />}
      </div>
      <Link className="hx-listing" to={'/jobs/' + job.id}
        state={{ results: route.pathname === '/jobs' ? route.search : '' }}>
        <h3>{job.title}</h3>
        <div className="summit-place">
          <MapPin aria-hidden="true" size={15} />
          <div><span>{job.location}</span> {type && <span>{type}</span>}</div>
        </div>
      </Link>
      {compare && <MatchBadge match={match} loading={matching} />}
      <footer>
        <span>{salary ? <>{salary.replace(' per month','')} <small>/ mo</small></> : 'Pay not listed'}</span>
        <ArrowUpRight aria-hidden="true" size={19} />
      </footer>
    </article>
  );
}
