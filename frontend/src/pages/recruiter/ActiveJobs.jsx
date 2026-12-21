import { api } from '../../lib/api';
import RecruiterLayout from '../../components/layout/RecruiterLayout';
import CompanyAccess from './CompanyAccess';
import Listings from './Listings';
import LoadState from './LoadState';
import useResource from './useResource';

export default function ActiveJobs() {
  const { loading, data, error, reload } = useResource(api.jobs.mine);
  return (
    <RecruiterLayout>
      <div className="px-4 md:px-margin-page py-8 max-w-[1280px] mx-auto">
        <div className="flex flex-wrap items-center justify-between gap-4 mb-6">
          <h1 className="font-bold text-[26px] text-text-primary tracking-tight">My jobs</h1>
        </div>
        <CompanyAccess />
        <p className="text-body-base text-text-secondary mb-5">
          Only approved, open jobs accept applications.
          Pausing a pending job keeps it closed even after approval.
        </p>
        {loading || error ? <LoadState label="jobs" error={error} reload={reload} /> : <Listings jobs={data.jobs} reload={reload} />}
      </div>
    </RecruiterLayout>
  );
}
