import { formatDate, formatWeekday } from '../../lib/utils.js';

// Display helpers only. The API enforces these checks on every request.
export function canReviewApplications(job) {
  return job.company_verified === true && job.review_status === 'approved';
}

export function listingStatus(job) {
  if (job.review_status === 'revoked') return 'Revoked';
  if (job.review_status === 'rejected') return 'Rejected';
  if (!canReviewApplications(job)) return 'Pending';
  return job.is_active === true ? 'Open' : 'Paused';
}

export function listingTotals(jobs) {
  const totals = { Open: 0, Pending: 0, Paused: 0, Rejected: 0, Revoked: 0, applications: 0 };
  for (const job of jobs) {
    totals[listingStatus(job)] += 1;
    if (canReviewApplications(job)) totals.applications += job.application_count ?? 0;
  }
  return totals;
}

// Step by 24 hours in IST, never by a browser-local date that can change at DST.
export function dailyApplications(applications, now = new Date()) {
  const buckets = new Map();
  for (let offset = 6; offset >= 0; offset--) {
    const date = now - offset * 86_400_000;
    const key = formatDate(date);
    buckets.set(key, { date: key, label: formatWeekday(date), count: 0 });
  }
  for (const app of applications) {
    const day = buckets.get(formatDate(app.applied_at));
    if (day) day.count += 1;
  }
  return Array.from(buckets.values());
}
