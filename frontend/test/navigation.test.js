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
