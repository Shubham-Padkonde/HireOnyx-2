import MoreRecords from '../../components/MoreRecords';
import useListPages from '../../lib/useListPages';
import { api } from '../../lib/api';
import RecruiterLayout from '../../components/layout/RecruiterLayout';
import CompanyAccess from './CompanyAccess';
import Listings from './Listings';
import LoadState from './LoadState';
import { onboarding } from './onboarding';
import useResource from './useResource';

export default function ActiveJobs({ compact = false, children }) {
  const listings = useResource(api.jobs.mine);
  const access = useResource(onboarding.load);
  const { records: jobs, more } = useListPages(listings.data, 'jobs', api.jobs.mine);

  // A reviewer can change posting access without changing any listings.
  function refresh() {
    access.reload();
    listings.reload();
  }

  return (
    <RecruiterLayout>
      <CompanyAccess title={compact ? 'Hiring board' : 'My jobs'} access={access} />
      {listings.loading || listings.error ? (
        <LoadState label={compact ? 'your dashboard' : 'jobs'} error={listings.error} reload={refresh} />
      ) : (
        <>
          <MoreRecords more={more} label="jobs" buttonClass="hr-btn hr-small" />
          <Listings jobs={jobs} reload={refresh} compact={compact} />
          {jobs.length > 0 && children}
        </>
      )}
    </RecruiterLayout>
  );
}
