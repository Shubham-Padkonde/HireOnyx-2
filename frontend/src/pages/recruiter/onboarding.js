import { request } from '../../lib/api';

export const onboarding = {
  load: () => request('/api/onboarding'),
  submit: body => request('/api/onboarding', { method: 'POST', body }),
  resubmitJob: (id, body) => request('/api/jobs/' + encodeURIComponent(id) + '/resubmit', { method: 'POST', body }),
};

// The server independently checks the current mailbox and employer at submission.
export function approvedCompanies(access) {
  if (access?.email_verified !== true) return [];
  return access.memberships.filter(link => link.review_status === 'approved' && link.company_verified === true);
}
