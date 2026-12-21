import { Link } from 'react-router-dom';
import { approvedCompanies, onboarding } from './onboarding';
import LoadState from './LoadState';
import useResource from './useResource';
import { Glyph, Heading } from './Workspace';

export default function CompanyAccess({ title }) {
  const { loading, data, error, reload } = useResource(onboarding.load);
  if (loading || error) {
    return <><Heading title={title} /><LoadState label="company access" error={error} reload={reload} /></>;
  }

  const approved = approvedCompanies(data);
  const pending = data.memberships.filter(item => item.review_status === 'pending').length;
  const needsAttention = data.memberships.length - approved.length - pending;
  let message = 'Verify your first company to start posting jobs.';
  if (!data.email_verified) message = 'Confirm your work email to request company access.';
  else if (data.memberships.length) {
    message = [
      approved.length === 1 ? approved[0].company : approved.length ? `${approved.length} verified companies` : '',
      pending && `${pending} company ${pending === 1 ? 'request' : 'requests'} pending`,
      needsAttention && `${needsAttention} ${needsAttention === 1 ? 'request needs' : 'requests need'} attention`,
    ].filter(Boolean).join(' · ');
  }

  return (
    <Heading title={title} description={message}>
      <div className="hr-actions">
        <Link to="/recruiter/onboarding" className={approved.length ? 'hr-btn' : 'hr-btn hr-primary'}>
          {data.email_verified ? 'Manage companies' : 'Verify work email'}
        </Link>
        {approved.length > 0 && (
          <Link to="/post-job" className="hr-btn hr-primary"><Glyph>add</Glyph>Post a job</Link>
        )}
      </div>
    </Heading>
  );
}
