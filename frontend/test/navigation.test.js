import assert from 'node:assert/strict';
import test from 'node:test';
import { destination } from '../src/lib/destination.js';
import { formatSalary } from '../src/lib/utils.js';

test('sign-in returns only to allowed local routes', () => {
  const job = '/jobs/11111111-2222-3333-4444-555555555555';
  assert.equal(destination({ role: 'seeker' }, job), job);
  for (const path of ['//example.test', 'https://example.test', '/review', '/post-job']) {
    assert.equal(destination({ role: 'seeker' }, path), '/dashboard');
  }
  assert.equal(destination({ role: 'recruiter' }, '/post-job'), '/post-job');
  assert.equal(destination({ role: 'seeker', is_reviewer: true }, '/review'), '/review');
});

test('salary includes its period, exact rupee values and explicit zero', () => {
  assert.equal(formatSalary(0, 12001), '₹0 – ₹12,001 per month');
  assert.equal(formatSalary(0, null), 'From ₹0 per month');
  assert.equal(formatSalary(null, null), null);
});
