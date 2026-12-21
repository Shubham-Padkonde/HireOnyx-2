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
      <CompanyAccess title="My jobs" />
      {loading || error ? <LoadState label="jobs" error={error} reload={reload} /> : (
        <Listings jobs={data.jobs} reload={reload} />
      )}
    </RecruiterLayout>
  );
}
