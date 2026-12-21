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

  // A reviewer can change posting access without changing any listings.
  function refresh() {
    access.reload();
    listings.reload();
  }

  return (
    <RecruiterLayout>
      <CompanyAccess title={compact ? 'Hiring overview' : 'My jobs'} access={access} />
      {listings.loading || listings.error ? (
        <LoadState label={compact ? 'your dashboard' : 'jobs'} error={listings.error} reload={refresh} />
      ) : (
        <>
          {listings.data.jobs.length > 0 && children}
          <Listings jobs={listings.data.jobs} reload={refresh} compact={compact} />
        </>
      )}
    </RecruiterLayout>
  );
}
