import assert from 'node:assert/strict';
import test from 'node:test';
import { canReviewApplications, dailyApplications, listingStatus, listingTotals } from '../src/pages/recruiter/listings.js';

const open = { company_verified: true, review_status: 'approved', is_active: true, application_count: 3 };

test('job labels only say open after both checks and while unpaused', () => {
  assert.equal(listingStatus(open), 'Open');
  assert.equal(listingStatus({ ...open, is_active: false }), 'Paused');
  assert.equal(listingStatus({ ...open, review_status: 'rejected' }), 'Rejected');
  assert.equal(listingStatus({ ...open, review_status: 'pending' }), 'Pending');
  assert.equal(listingStatus({ ...open, review_status: 'revoked' }), 'Revoked');
  assert.equal(listingStatus({ ...open, company_verified: false }), 'Pending');
  assert.equal(listingStatus({ is_active: true }), 'Pending');
  assert.equal(canReviewApplications({ ...open, is_active: false }), true);
  assert.equal(canReviewApplications({ ...open, company_verified: 'false' }), false);
});

test('dashboard totals include real counts on paused jobs and exclude inaccessible applicants', () => {
  const jobs = [
    open,
    { ...open, is_active: false, application_count: 1 },
    { ...open, review_status: 'pending' },
    { ...open, company_verified: false },
    { ...open, review_status: 'rejected' },
    { ...open, review_status: 'revoked' },
  ];
  assert.deepEqual(listingTotals(jobs), { Open: 1, Paused: 1, Pending: 2, Rejected: 1, Revoked: 1, applications: 4 });
  assert.equal(listingTotals([]).applications, 0);
});

test('report chart counts the last seven IST dates, preserving days without applications', () => {
  const now = new Date('2026-01-01T10:00:00+05:30');
  const applications = [
    new Date('2025-12-25T23:55:00+05:30'),
    new Date('2025-12-26T00:05:00+05:30'),
    new Date('2025-12-31T23:55:00+05:30'),
    new Date('2026-01-01T00:05:00+05:30'),
    new Date('2026-01-01T09:00:00+05:30'),
  ].map(date => ({ applied_at: date.toISOString() }));
  const days = dailyApplications(applications, now);
  assert.deepEqual(days.map(day => day.count), [1, 0, 0, 0, 0, 1, 2]);
  assert.equal(days[6].label, 'Thu');
});
