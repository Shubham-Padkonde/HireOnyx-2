import { useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import RecruiterLayout from '../../components/layout/RecruiterLayout';
import { dailyApplications } from './listings';
import CompanyAccess from './CompanyAccess';
import Listings from './Listings';
import LoadState from './LoadState';
import useResource from './useResource';
import { Glyph } from './Workspace';

const statuses = [
  ['applied', 'Applied', '#ff5823'],
  ['reviewing', 'Reviewing', '#6862de'],
  ['selected', 'Selected', '#179673'],
  ['rejected', 'Rejected', '#b4b5be'],
];

function Pipeline({ apps }) {
  const stages = statuses.map(([key, label, color]) => ({
    key, label, color, count: apps.filter(a => a.status === key).length,
  }));
  const total = apps.length;
  return (
    <section className="hr-panel hr-pipeline">
      <div className="hr-between">
        <h2>Candidate pipeline</h2>
        <Link className="hr-link" to="/recruiter/candidates" aria-label="All candidates"><Glyph>arrow_forward</Glyph></Link>
      </div>
      <div className="hr-split">
        <div className="hr-ring" aria-hidden="true">
          <svg viewBox="0 0 120 120" fill="none" strokeWidth="14">
            {!total && <circle cx="60" cy="60" r="52" stroke="var(--c-s2)" />}
            {stages.map(({ key, count, color }, i) => {
              if (!count) return null;
              const share = 100 * count / total;
              const start = 100 * stages.slice(0,i).reduce((sum, v) => sum + v.count, 0) / total;
              const extent = count === total ? 100 : share - Math.min(.85, share * .1);
              return <circle key={key} stroke={color} cx="60" cy="60" r="52" pathLength="100"
                strokeDasharray={extent + ' ' + (100 - extent)} strokeDashoffset={-start} />;
            })}
          </svg>
          <div><strong>{total}</strong><small>All time</small></div>
        </div>
        <div className="hr-stage-links">
          {stages.map(({ key, label, count, color }) => (
            <Link key={key} to={'/recruiter/candidates?status=' + key}>
              <span style={{background:color}} />{label} <strong>{count}</strong>
            </Link>
          ))}
        </div>
      </div>
    </section>
  );
}

function recentBuckets(apps, now) {
  const step = 4 * 60 * 60 * 1000;
  return Array.from({length:12}, (_, i) => {
    const from = now - (12 - i) * step;
    const to = from + step;
    const label = i === 11 ? 'Now' : i % 2 ? '−' + (11 - i) * 4 + 'h' : '';
    const count = apps.filter(a => {
      const when = Date.parse(a.applied_at);
      return when > from && when <= to;
    }).length;
    return { label, date: (12 - i) * 4 + ' to ' + (11 - i) * 4 + ' hours ago', count };
  });
}

function Activity({ apps }) {
  const [week, setWeek] = useState(false);
  const [now] = useState(Date.now);
  const days = week ? dailyApplications(apps, new Date(now)) : recentBuckets(apps, now);
  const total = days.reduce((sum, b) => sum + b.count, 0);
  const high = Math.max(1,...days.map(d => d.count));
  return (
    <section className="hr-panel hr-activity">
      <div className="hr-between">
        <h2>Applications <span>{total}</span></h2>
        <select aria-label="Application activity range" value={week ? 'week' : 'hours'} onChange={e => setWeek(e.target.value === 'week')}>
          <option value="hours">Last 48 hours</option>
          <option value="week">Last 7 days</option>
        </select>
      </div>
      {total ? <ol aria-label="Applications by time" className="hr-histogram">
        {days.map(d => (
          <li key={d.date} title={d.date + ' · ' + d.count}>
            <div><span style={{height: 100 * d.count / high + '%'}}>
              {d.count > 0 && <b aria-hidden="true">{d.count}</b>}
            </span></div>
            <small aria-hidden="true">{d.label}</small>
            <span className="sr-only">{d.date}, {d.count} applications</span>
          </li>
        ))}
      </ol> : <p>No applications in this period.</p>}
    </section>
  );
}

function Insights() {
  const { data, loading, error, reload } = useResource(api.applications.summary);
  if (loading || error) return <LoadState error={error} reload={reload} label="application activity" />;
  return <div className="hr-insights">
    <Activity apps={data.applications} />
    <Pipeline apps={data.applications} />
  </div>;
}

export default function RecruiterDashboard() {
  const { data, loading, error, reload } = useResource(api.jobs.mine);
  return (
    <RecruiterLayout>
      <CompanyAccess title="Hiring overview" />
      {loading || error ? <LoadState error={error} reload={reload} label="your dashboard" /> : (
        <>
          {data.jobs.length > 0 && <Insights />}
          <Listings jobs={data.jobs} reload={reload} compact />
        </>
      )}
    </RecruiterLayout>
  );
}
