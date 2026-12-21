import { api } from '../../lib/api';
import RecruiterLayout from '../../components/layout/RecruiterLayout';
import { listingTotals } from './listings';
import CompanyAccess from './CompanyAccess';
import Listings from './Listings';
import LoadState from './LoadState';
import useResource from './useResource';
import { Metrics } from './Workspace';

export default function RecruiterDashboard() {
  const { data, loading, error, reload } = useResource(api.jobs.mine);
  const totals = listingTotals(data?.jobs ?? []);
  const metrics = [
    { label: 'Open jobs', value: totals.Open, icon: 'work_outline', to: '/recruiter/jobs?status=Open' },
    { label: 'Awaiting approval', value: totals.Pending, icon: 'schedule', to: '/recruiter/jobs?status=Pending' },
    { label: 'Paused jobs', value: totals.Paused, icon: 'pause_circle', to: '/recruiter/jobs?status=Paused' },
    { label: 'Applications', value: totals.applications, icon: 'group', to: '/recruiter/candidates' },
  ];

  return (
    <RecruiterLayout>
      <CompanyAccess title="Overview" />
      {loading || error ? <LoadState error={error} reload={reload} label="your dashboard" /> : (
        <>
          <Metrics items={metrics} />
          <Listings jobs={data.jobs} reload={reload} compact />
        </>
      )}
    </RecruiterLayout>
  );
}
