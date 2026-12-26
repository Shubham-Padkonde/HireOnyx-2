import { collectPages } from '../../lib/listPages';
import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { daysAgo, formatDateTime } from '../../lib/utils';
import { listingStatus, canReviewApplications, dailyApplications } from './listings';
import LoadState from './LoadState';
import useResource from './useResource';
import RecruiterLayout from '../../components/layout/RecruiterLayout';

import { Glyph, Heading, Metrics, EmptyList } from './Workspace';

async function loadReport() {
  const [{ jobs }, { applications }] = await Promise.all([collectPages(api.jobs.mine, 'jobs'), collectPages(api.applications.summary, 'applications')]);
  return { jobs, apps: applications };
}

export default function Reports() {
  const { loading, error, reload, data } = useResource(loadReport);
  if (loading || error) {
    return (
      <RecruiterLayout>
        <div className="p-6"><LoadState label="reports" error={error} reload={reload} /></div>
      </RecruiterLayout>
    );
  }

  const { jobs, apps } = data;
  const activeJobs = jobs.filter(job => listingStatus(job) === 'Open').length;
  const totalApps = apps.length;
  if (!totalApps) {
    const guidance = activeJobs
      ? 'Check back after a candidate applies. You’ll see daily counts and the status of each application.'
      : 'Applications appear here after an approved job opens and a candidate applies.';
    return (
      <RecruiterLayout>
        <Heading title="Reports" description={`${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'} submitted · ${activeJobs} open`} />
        <div className="hr-panel">
          <EmptyList icon="bar_chart" title="No applications yet" detail={guidance}>
            <Link to="/recruiter/jobs" className="hr-btn hr-small">Check job listings <Glyph>arrow_forward</Glyph></Link>
          </EmptyList>
        </div>
      </RecruiterLayout>
    );
  }
  const statusCounts = { applied: 0, reviewing: 0, selected: 0, rejected: 0 };
  const jobAppCounts = {};
  for (const app of apps) {
    statusCounts[app.status]++;
    jobAppCounts[app.job_id] = (jobAppCounts[app.job_id] || 0) + 1;
  }
  const topJobs = jobs
    .filter(canReviewApplications)
    .map(job => ({ ...job, appCount: jobAppCounts[job.id] || 0 }))
    .sort((a, b) => b.appCount - a.appCount)
    .slice(0, 5);

  const dayBuckets = dailyApplications(apps);
  const maxDay = Math.max(...dayBuckets.map(b => b.count), 1);

  const items = [
    { label: 'Jobs submitted', value: jobs.length, sub: `${activeJobs} open`, icon: 'work_outline' },
    { label: 'Applications', value: totalApps, sub: `${statusCounts.reviewing} in review`, icon: 'group' },
    { label: 'Awaiting review', value: statusCounts.applied, sub: 'New applications', icon: 'schedule' },
    { label: 'Selected', value: statusCounts.selected, sub: 'Applications', icon: 'check_circle' },
  ];

  return (
    <RecruiterLayout>
      <Heading title="Reports" description="Applications for approved jobs you can currently manage.">
        <Link to="/recruiter/candidates" className="hr-btn hr-primary">View candidates <Glyph>arrow_forward</Glyph></Link>
      </Heading>
      <Metrics items={items} />
      <div className="hr-panel hr-charts">
        <section>
          <h2>Applications by status</h2>
          <p>Current share of all applications</p>
          <div className="hr-bars">
            {Object.entries(statusCounts).map(([label, count]) => {
              const pct = 100 * count / totalApps;
              return (
                <div key={label}>
                  <span>{label[0].toUpperCase() + label.slice(1)}</span>
                  <div className="hr-track"><div style={{ width: pct + '%' }} /></div>
                  <strong>{count}</strong>
                  <small>{Math.round(pct)}%</small>
                </div>
              );
            })}
          </div>
        </section>
        <section>
          <h2>Last 7 days</h2>
          <p>Applications by day in India Standard Time (IST)</p>
          <div className="hr-days">
            {dayBuckets.map(b => (
              <div key={b.date} title={b.date}>
                <strong>{b.count}</strong>
                <div className="hr-column"><div style={{ height: 100 * b.count / maxDay + '%' }} /></div>
                <span>{b.label}</span>
              </div>
            ))}
          </div>
        </section>
      </div>
      <section>
        <div className="hr-between">
          <h2>Top jobs by applications</h2>
          <Link to="/recruiter/jobs" className="hr-link">View all <Glyph>arrow_forward</Glyph></Link>
        </div>
        <div className="hr-panel hr-list">
          {topJobs.length === 0 ? (
            <EmptyList icon="work_outline" title="Approved jobs will appear here.">
              <Link to="/post-job" className="hr-btn hr-small"><Glyph>add</Glyph>Post a job</Link>
            </EmptyList>
          ) : (
            <div className="hr-volume hr-table-head" aria-hidden="true">
              <span>Job</span><span>Applications</span><span>Status</span><span>Submitted</span>
            </div>
          )}
          {topJobs.map(job => (
            <Link key={job.id} className="hr-volume" to={`/recruiter/jobs/${encodeURIComponent(job.id)}/applicants`}>
              <div className="hr-identity">
                <h3><bdi>{job.title}</bdi></h3><p><bdi>{job.company}</bdi></p>
              </div>
              <div className="hr-rank">
                <strong>{job.appCount}</strong><span>{job.appCount === 1 ? 'application' : 'applications'}</span>
                <div className="hr-track"><div style={{ width: 100 * job.appCount / (topJobs[0].appCount || 1) + '%' }} /></div>
              </div>
              <span className="hr-status" data-status={listingStatus(job)}>{listingStatus(job)}</span>
              <p title={formatDateTime(job.created_at)}>{daysAgo(job.created_at)}</p>
            </Link>
          ))}
        </div>
      </section>
    </RecruiterLayout>
  );
}
