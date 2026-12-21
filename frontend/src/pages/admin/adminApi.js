import { request } from '../../lib/api';

// Load only the current admin view. Never cache identities, decisions or codes.
export async function loadAdminPage(page, signal) {
  const get = resource => request('/api/review/' + resource, { signal });
  if (page === 'overview') return get('overview');
  if (page === 'history') {
    const [reviews, accounts] = await Promise.all([get('history'), get('account-events')]);
    return [...reviews.events, ...accounts.events, ...(accounts.accessEvents || [])]
      .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
  }
  const result = await get(page);
  return result[page];
}

export function recordDecision({ type, item, recruiter }, status, reason, workEmail) {
  const patch = (resource, id, body) => request('/api/review/' + resource + '/' + encodeURIComponent(id), {
    method: 'PATCH', body,
  });
  if (type === 'account') {
    return patch('accounts', recruiter.id, {
      disabled: status === 'disabled', reason, revision: recruiter.account_revision,
    });
  }
  if (type === 'report') {
    return patch('reports', item.id, { status, reason, revision: item.job.revision });
  }
  const body = { review_status: status, revision: item.revision };
  if (status !== 'approved') body.reason = reason;
  if (type === 'job') return patch('jobs', item.id, body);
  if (status === 'approved') {
    body.authority_verified = true;
    body.work_email = workEmail;
  }
  return patch('memberships', item.membership_id, body);
}
