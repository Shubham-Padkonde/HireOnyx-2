// Only carry filters that the destination page actually understands. Never
// forward the raw search string, even when it came from router history.
const statuses = {
  '/admin/recruiters': ['pending', 'approved', 'inactive', 'rejected', 'revoked', 'awaiting email', 'no request', 'disabled'],
  '/admin/jobs': ['pending', 'approved', 'rejected', 'revoked', 'paused', 'public'],
  '/admin/reports': ['pending', 'dismissed', 'revoked'],
  '/admin/history': ['companies', 'jobs', 'reports', 'accounts', 'security'],
  '/recruiter/jobs': ['Open', 'Pending', 'Paused', 'Rejected', 'Revoked'],
  '/recruiter/candidates': ['applied', 'reviewing', 'selected', 'rejected'],
};
const applicants = /^\/recruiter\/jobs\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}\/applicants$/i;
const types = ['full-time', 'part-time', 'remote', 'contract', 'internship'];

function jobFilters(input, output) {
  if (input.get('view') === 'saved') output.set('view', 'saved');
  for (const [field, limit] of [['q', 160], ['location', 100]]) {
    const value = input.get(field)?.trim();
    if (value && value.length <= limit && !/[\p{Cc}\p{Cf}]/u.test(value)) output.set(field, value);
  }
  const role = input.get('role');
  if (['engineer', 'design', 'product', 'data'].includes(role)) output.set('role', role);
  const salary = input.get('minSalary');
  if (/^[1-9]\d{0,9}$/.test(salary) && Number(salary) <= 2147483647) output.set('minSalary', salary);
  if (input.get('sort') === 'salary') output.set('sort', 'salary');
  for (const type of new Set(input.getAll('type'))) {
    if (types.includes(type)) output.append('type', type);
  }
  const page = input.get('page');
  if (/^[1-9]\d{0,6}$/.test(page)) output.set('page', page);
}

export function returnPath({ pathname, search }) {
  if (!search || search.length > 4096 || search.includes('#')) return pathname;
  const input = new URLSearchParams(search);
  const output = new URLSearchParams();
  if (pathname === '/jobs') jobFilters(input, output);
  else {
    const queue = applicants.test(pathname) ? '/recruiter/candidates' : pathname;
    const status = input.get('status');
    if (Object.hasOwn(statuses, queue) && statuses[queue].includes(status)) output.set('status', status);
  }
  return output.size ? pathname + '?' + output : pathname;
}

// Only carry a public jobs path through sign-in and email confirmation.
export function verificationState(from) {
  if (typeof from !== 'string') return;
  if (/^\/jobs(?:\?|$)/i.test(from)) {
    return { from: returnPath({ pathname: '/jobs', search: from.slice(5) }) };
  }
  if (/^\/jobs\/[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i.test(from)) return { from };
}

// Allow only known internal destinations compatible with this profile.
export function destination(profile, from) {
  if (from === '/account') return from;
  const pathname = typeof from === 'string' ? from.split('?', 1)[0] : '';
  if (profile.is_reviewer && /^\/admin(?:\/(recruiters|jobs|reports|history))?$/.test(pathname)) {
    return returnPath({ pathname, search: from.slice(pathname.length) });
  }
  if (from === '/review' && profile.is_reviewer) return '/admin';
  if (profile.role === 'seeker' && !profile.is_reviewer && profile.email_verified === false) return '/verify-email';
  if (profile.role === 'recruiter' && !profile.is_reviewer && profile.email_verified === false) return '/recruiter/onboarding';
  const job = verificationState(from);
  if (job) return job.from;
  if (profile.role === 'recruiter') {
    if (/^\/(post-job|recruiter\/(onboarding|jobs|reports|candidates))$/.test(pathname) || applicants.test(pathname)) {
      return returnPath({ pathname, search: from.slice(pathname.length) });
    }
    return '/recruiter/dashboard';
  }
  return '/dashboard';
}
