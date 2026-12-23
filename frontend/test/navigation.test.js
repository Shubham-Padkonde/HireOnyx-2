import assert from 'node:assert/strict';
import test from 'node:test';
import { destination, verificationState } from '../src/lib/destination.js';
import { formatSalary } from '../src/lib/utils.js';

test('sign-in returns only to allowed local routes', () => {
  const job = '/jobs/11111111-2222-3333-4444-555555555555';
  assert.equal(destination({ role: 'seeker' }, '/account'), '/account');
  assert.equal(destination({ role: 'seeker' }, '/admin/reports'), '/dashboard');
  assert.equal(destination({ role: 'seeker', is_reviewer: true }, '/admin/reports'), '/admin/reports');
  assert.equal(destination({ role: 'seeker' }, job), job);
  for (const path of ['//example.test', 'https://example.test', '/review', '/post-job']) {
    assert.equal(destination({ role: 'seeker' }, path), '/dashboard');
  }
  assert.equal(destination({ role: 'recruiter', email_verified: true }, '/post-job'), '/post-job');
  assert.equal(destination({ role: 'recruiter', email_verified: false }, '/post-job'), '/recruiter/onboarding');
  assert.equal(destination({ role: 'recruiter', email_verified: false }, job), '/recruiter/onboarding');
  assert.equal(destination({ role: 'recruiter', is_reviewer: true }, '/admin/jobs'), '/admin/jobs');
  assert.equal(destination({ role: 'seeker' }, '/admin/jobs'), '/dashboard');
  assert.equal(destination({ role: 'seeker', is_reviewer: true }, '/review'), '/admin');
});

test('salary includes its period, exact rupee values and explicit zero', () => {
  assert.equal(formatSalary(0, 12001), '₹0 – ₹12,001 per month');
  assert.equal(formatSalary(0, null), 'From ₹0 per month');
  assert.equal(formatSalary(null, null), null);
});

test('candidate verification preserves safe job links without blocking independent admin access', () => {
  const user = { role: 'seeker', email_verified: false };
  const job = '/jobs/11111111-2222-3333-4444-555555555555';
  assert.equal(destination(user, job), '/verify-email');
  assert.equal(destination(user), '/verify-email');
  assert.equal(destination({ ...user, email_verified: true }, job), job);
  assert.equal(destination({ ...user, is_reviewer: true }, '/admin'), '/admin');
  assert.deepEqual(verificationState(job), { from: job });
  assert.deepEqual(verificationState('/jobs'), { from: '/jobs' });
  for (const from of [null, '/review', '/dashboard', '/admin', '//example.test', '/jobs/' + '-'.repeat(36), job + '?x']) {
    assert.equal(verificationState(from), undefined);
  }
});

test('return from sign-in preserves only recognized job filters through email verification', () => {
  const user = { role: 'seeker', email_verified: true };
  const search = '/jobs?view=saved&q=C%2B%2B+engineer&location=Pune&role=engineer&minSalary=45000&sort=salary&type=remote&type=contract&page=2';
  const from = search + '&type=remote&next=elsewhere&unknown=123&type=unexpected';
  assert.deepEqual(verificationState(from), { from: search });
  assert.equal(destination(user, from), search);
  assert.equal(destination({ ...user, email_verified: false }, from), '/verify-email');
  assert.equal(destination(user, '/jobs?role=other&view=admin&page=-1&minSalary=2147483648&sort=random&q=a%00b'), '/jobs');
  assert.equal(destination(user, '/jobs?q=' + 'a'.repeat(161) + '&location=' + 'b'.repeat(101)), '/jobs');
  assert.equal(destination(user, '/jobs?location=New%20Delhi&q=QA%26type%3Dremote'), '/jobs?q=QA%26type%3Dremote&location=New+Delhi');
});

test('protected queues preserve only role-compatible status filters', () => {
  const reviewer = { role: 'seeker', is_reviewer: true };
  const recruiter = { role: 'recruiter', email_verified: true };
  const applicants = '/recruiter/jobs/11111111-2222-3333-4444-555555555555/applicants';
  for (const route of ['/admin/history?status=security', '/admin/jobs?status=public',
    '/admin/recruiters?status=awaiting+email', '/admin/reports?status=revoked']) {
    assert.equal(destination(reviewer, route + '&extra=discard'), route);
    assert.equal(destination(recruiter, route), '/recruiter/dashboard');
  }
  for (const route of ['/recruiter/jobs?status=Open', '/recruiter/candidates?status=reviewing', applicants + '?status=selected']) {
    assert.equal(destination(recruiter, route + '&extra=discard'), route);
    assert.equal(destination(reviewer, route), '/dashboard');
  }
  assert.equal(destination(reviewer, '/admin/history?status=pending'), '/admin/history');
  assert.equal(destination(recruiter, '/recruiter/candidates?status=Open'), '/recruiter/candidates');
  assert.equal(destination(recruiter, '/recruiter/jobs?status=Open%26q%3Ddiscard'), '/recruiter/jobs');
  assert.equal(destination(reviewer, '//example.test/admin/jobs?status=public'), '/dashboard');
});
