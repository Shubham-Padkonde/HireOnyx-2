import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import RecruiterLayout from '../../components/layout/RecruiterLayout';
import { listingTotals } from './listings';
import Listings from './Listings';
import LoadState from './LoadState';
import useResource from './useResource';

export default function RecruiterDashboard() {
  const { data, loading, error, reload } = useResource(api.jobs.mine);
  const totals = listingTotals(data?.jobs ?? []);
  const metrics = [
    { label: 'Open jobs', value: totals.Open, icon: 'work' },
    { label: 'Awaiting approval', value: totals.Pending, icon: 'schedule' },
    { label: 'Paused after approval', value: totals.Paused, icon: 'pause' },
    { label: 'Applications', value: totals.applications, icon: 'people' },
  ];

  return (
    <RecruiterLayout>
      <div className="px-4 md:px-margin-page py-8 max-w-[1280px] mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <div>
            <h1 className="font-bold text-[26px] text-text-primary tracking-tight">Overview</h1>
            <p className="text-body-sm text-text-secondary mt-1">Applications are visible for approved roles with current company authorization.</p>
          </div>
          <Link to="/post-job" className="inline-flex items-center gap-2 h-10 px-5 bg-primary-container text-white font-semibold text-[14px] rounded-lg hover:opacity-90">
            <span className="material-symbols-outlined text-[16px]" aria-hidden="true">add</span>
            Post Job
          </Link>
        </div>
        {loading || error ? <LoadState error={error} reload={reload} label="your dashboard" /> : (
          <>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 mb-8">
              {metrics.map(metric => (
                <div key={metric.label} className="bg-surface-card border border-border-default rounded-xl p-4">
                  <div className="flex items-start justify-between mb-3">
                    <p className="font-mono text-[11px] font-semibold text-text-secondary uppercase tracking-wide">{metric.label}</p>
                    <span aria-hidden="true" className="material-symbols-outlined text-[18px] text-text-muted">{metric.icon}</span>
                  </div>
                  <p className="font-bold text-[28px] text-text-primary font-mono leading-none">{metric.value}</p>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
              <h2 className="text-headline-sm text-text-primary">Your listings</h2>
              <Link to="/recruiter/jobs" className="text-primary hover:underline text-body-sm">Manage all jobs ({data.jobs.length})</Link>
            </div>
            <Listings jobs={data.jobs} reload={reload} compact />
          </>
        )}
      </div>
    </RecruiterLayout>
  );
}
