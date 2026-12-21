import { Link } from 'react-router-dom';
import { api } from '../../lib/api';
import RecruiterLayout from '../../components/layout/RecruiterLayout';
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
          <Link to="/post-job" className="inline-flex items-center gap-2 h-10 px-5 bg-primary-container text-white font-semibold text-[14px] rounded-lg hover:opacity-90">
            <span aria-hidden="true" className="material-symbols-outlined text-[16px]">add</span>
            Post New Job
          </Link>
        </div>
        <p className="text-body-base text-text-secondary mb-5">
          Only open jobs accept applications. A reviewer must verify your authority for each company and approve each listing.
          Pausing a pending job keeps it closed even after approval.
        </p>
        {loading || error ? <LoadState label="jobs" error={error} reload={reload} /> : <Listings jobs={data.jobs} reload={reload} />}
      </div>
    </RecruiterLayout>
  );
}
