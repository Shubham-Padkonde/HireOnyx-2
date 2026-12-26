import { collectPages, pagePath } from '../../lib/listPages';
import { request } from '../../lib/api';

export const onboarding = {
  load: () => collectPages(page => request(pagePath('/api/onboarding', page)), 'memberships'),
  submit: body => request('/api/onboarding', { method: 'POST', body }),
  resubmitJob: (id, body) => request('/api/jobs/' + encodeURIComponent(id) + '/resubmit', { method: 'POST', body }),
};

// Approval is a past decision. Current authority also depends on email and renewal.
export function companyStatus(link) {
  return link.review_status === 'approved' && link.company_verified !== true ? 'inactive' : link.review_status;
}

export function approvedCompanies(access) {
  if (access?.email_verified !== true) return [];
  return access.memberships.filter(link => companyStatus(link) === 'approved');
}
