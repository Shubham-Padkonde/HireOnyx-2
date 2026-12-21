import { Link, useLocation } from 'react-router-dom';
import { formatSalary, formatType } from '../../lib/utils';
import MatchBadge from '../ai/MatchBadge';
import CompanyMark from './CompanyMark';

export default function JobCard({ job, compare, matching, match }) {
  const route = useLocation();
  const salary = formatSalary(job.salary_min,job.salary_max);
  return (
    <Link className={'hx-listing' + (compare ? ' is-matched' : '')} to={'/jobs/' + job.id}
      state={{ results: route.pathname === '/jobs' ? route.search : '' }}>
      <CompanyMark name={job.company} />
      <span className="hx-role"><strong>{job.title}</strong><span>{job.company}</span></span>
      <span className="hx-cityName">{job.location}</span>
      <span className="hx-type">{formatType(job.type)}</span>
      <span className="hx-pay">{salary ? <>{salary.replace(' per month','')} <small>/ mo</small></> : 'Pay not listed'}</span>
      {compare && <span className="hx-score"><MatchBadge match={match} loading={matching} /></span>}
      <span aria-hidden="true" className="material-symbols-outlined hx-arrow">north_east</span>
    </Link>
  );
}
