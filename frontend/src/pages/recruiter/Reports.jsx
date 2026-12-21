import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import { daysAgo } from '../../lib/utils';
import { listingStatus, canReviewApplications, dailyApplications } from './listings';
import LoadState from './LoadState';
import useResource from './useResource';
import RecruiterLayout from '../../components/layout/RecruiterLayout';

function StatCard({ label, value, sub, icon }) {
  return (
    <div className="bg-surface-card border border-border-default rounded-xl p-5">
      <div className="flex items-start justify-between mb-3">
        <p className="font-mono text-[10px] font-semibold text-text-muted uppercase tracking-[0.1em] leading-tight">{label}</p>
        <span className="material-symbols-outlined text-[18px] text-text-muted">{icon}</span>
      </div>
      <p className="font-bold text-[28px] text-text-primary font-mono leading-none mb-1">{value}</p>
      {sub && <p className="text-[12px] text-text-secondary">{sub}</p>}
    </div>
  );
}

function StatusBar({ label, count, total, color }) {
  const pct = total > 0 ? Math.round((count / total) * 100) : 0;
  return (
    <div className="flex items-center gap-4">
      <div className="w-24 flex-shrink-0 text-right">
        <p className="text-[12px] font-medium text-text-secondary">{label}</p>
      </div>
      <div className="flex-1 h-7 bg-surface-container-low border border-border-default rounded-lg overflow-hidden">
        <div className={`h-full rounded-lg transition-all duration-500 ${color}`} style={{ width: `${pct}%` }} />
      </div>
      <div className="w-16 flex-shrink-0 flex items-center gap-1.5">
        <span className="font-mono text-[13px] font-bold text-text-primary">{count}</span>
        <span className="text-[11px] text-text-muted">({pct}%)</span>
      </div>
    </div>
  );
}

async function loadReport() {
  const [{ jobs }, { applications }] = await Promise.all([api.jobs.mine(), api.applications.summary()]);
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

  return (
    <RecruiterLayout>
      <div className="px-4 md:px-margin-page pt-8 pb-16 max-w-[1280px] mx-auto w-full">

        {/* Header */}
        <div className="mb-8">
          <h1 className="font-bold text-[26px] text-text-primary tracking-tight">Reports</h1>
          <p className="text-body-sm text-text-secondary mt-1">Application counts cover approved listings where your company authorization is current.</p>
        </div>

        {/* Stat cards */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-8">
          <StatCard label="Jobs submitted" value={jobs.length} sub={`${activeJobs} open`} icon="work" />
          <StatCard label="Total Applications" value={totalApps} sub={`${statusCounts.reviewing} in review`} icon="people" />
          <StatCard label="Awaiting review" value={statusCounts.applied} sub="new applications" icon="schedule" />
          <StatCard label="Selected" value={statusCounts.selected} sub="applications" icon="check_circle" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 mb-6">

          {/* Application statuses */}
          <div className="bg-surface-card border border-border-default rounded-xl p-6">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="font-semibold text-[16px] text-text-primary">Application statuses</h2>
                <p className="text-[12px] text-text-secondary mt-0.5">Share of applications by current status</p>
              </div>
              <span className="material-symbols-outlined text-[20px] text-text-muted">filter_alt</span>
            </div>
            {totalApps === 0 ? (
              <div className="text-center py-8">
                <span className="material-symbols-outlined text-[40px] text-border-default block mb-2">bar_chart</span>
                <p className="text-body-sm text-text-muted">No applications yet</p>
              </div>
            ) : (
              <div className="space-y-3">
                <StatusBar label="Applied" count={statusCounts.applied} total={totalApps} color="bg-primary-container" />
                <StatusBar label="Reviewing" count={statusCounts.reviewing} total={totalApps} color="bg-score-mid-text" />
                <StatusBar label="Selected" count={statusCounts.selected} total={totalApps} color="bg-score-high-text" />
                <StatusBar label="Rejected" count={statusCounts.rejected} total={totalApps} color="bg-error" />
              </div>
            )}
          </div>

          {/* Daily applications chart */}
          <div className="bg-surface-card border border-border-default rounded-xl p-6">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h2 className="font-semibold text-[16px] text-text-primary">Applications (7 days)</h2>
                <p className="text-[12px] text-text-secondary mt-0.5">Daily application volume in your local time</p>
              </div>
              <span className="material-symbols-outlined text-[20px] text-text-muted">calendar_month</span>
            </div>
            <div className="flex items-end justify-between gap-1.5 h-32">
              {dayBuckets.map(b => (
                <div key={b.date} className="flex-1 flex flex-col items-center gap-1.5">
                  <div className="w-full flex items-end" style={{ height: '96px' }}>
                    <div
                      className="w-full bg-primary-container rounded-t-sm transition-all duration-500"
                      style={{ height: `${(b.count / maxDay) * 96}px` }}
                    />
                  </div>
                  <span className="font-mono text-[10px] text-text-muted">{b.label}</span>
                  <span className="font-mono text-[10px] font-semibold text-primary">{b.count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Top jobs table */}
        <div className="bg-surface-card border border-border-default rounded-xl overflow-hidden">
          <div className="px-6 py-4 border-b border-border-default bg-surface-container-low flex items-center justify-between">
            <div>
              <h2 className="font-semibold text-[16px] text-text-primary">Jobs by application volume</h2>
              <p className="text-[12px] text-text-secondary mt-0.5">Up to five approved jobs with current company authorization</p>
            </div>
            <Link to="/recruiter/jobs" className="text-[13px] font-medium text-primary hover:underline flex items-center gap-1">
              View all <span className="material-symbols-outlined text-[14px]">arrow_forward</span>
            </Link>
          </div>

          {topJobs.length === 0 ? (
            <div className="flex flex-col items-center justify-center py-16">
              <span className="material-symbols-outlined text-[40px] text-border-default block mb-3">work_outline</span>
              <p className="text-body-sm text-text-muted">Approved jobs will appear here.</p>
              <Link to="/post-job" className="mt-4 inline-flex items-center gap-1.5 h-9 px-4 bg-primary-container text-white text-[13px] font-semibold rounded-lg hover:opacity-90">
                <span className="material-symbols-outlined text-[15px]">add</span>Post a Job
              </Link>
            </div>
          ) : (
            <div className="overflow-x-auto">
            <table className="w-full min-w-[500px] text-left border-collapse">
              <thead>
                <tr className="h-8 border-b border-border-default">
                  <th className="px-6 font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.06em]">Job</th>
                  <th className="px-6 font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.06em]">Applications</th>
                  <th className="px-6 font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.06em]">Status</th>
                  <th className="px-6 font-mono text-[11px] font-semibold text-text-muted uppercase tracking-[0.06em]">Submitted</th>
                </tr>
              </thead>
              <tbody>
                {topJobs.map((job, i) => {
                  const maxApps = topJobs[0].appCount || 1;
                  return (
                    <tr key={job.id} className="border-b border-border-default last:border-0 hover:bg-surface-container-low transition-colors">
                      <td className="px-6 h-row-height [overflow-wrap:anywhere]">
                        <div className="flex items-center gap-3">
                          <div className="w-6 h-6 rounded flex items-center justify-center font-bold text-[10px] text-text-muted bg-surface-container-high border border-border-default flex-shrink-0">
                            {i + 1}
                          </div>
                          <div>
                            <p className="text-[14px] font-medium text-text-primary">{job.title}</p>
                            <p className="text-[12px] text-text-muted">{job.company}</p>
                          </div>
                        </div>
                      </td>
                      <td className="px-6">
                        <div className="flex items-center gap-3">
                          <span className="font-mono text-[15px] font-bold text-text-primary">{job.appCount}</span>
                          <div className="flex-1 max-w-[80px] h-1.5 bg-surface-container-high rounded-full overflow-hidden">
                            <div className="h-full bg-primary-container rounded-full" style={{ width: `${(job.appCount / maxApps) * 100}%` }} />
                          </div>
                        </div>
                      </td>
                      <td className="px-6 text-[12px] text-text-secondary">{listingStatus(job)}</td>
                      <td className="px-6 font-mono text-[12px] text-text-muted">{daysAgo(job.created_at)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
        </div>
      </div>
    </RecruiterLayout>
  );
}
