import assert from 'node:assert/strict';
import test from 'node:test';
import { daysAgo, formatDate, formatDateTime, formatTime } from '../src/lib/utils.js';
import { dailyApplications } from '../src/pages/recruiter/listings.js';

test('timestamps with different source offsets share a calendar and clock in India', () => {
  const instants = [
    '2026-12-31T18:30:02.000Z',
    '2026-12-31T10:30:02-08:00',
    '2027-01-01T00:00:02+05:30',
    new Date('2027-01-01T08:30:02+14:00'),
  ];
  for (const instant of instants) {
    assert.equal(formatDate(instant), '1 Jan 2027');
    assert.equal(formatTime(instant), '00:00 IST');
    assert.equal(formatDateTime(instant, { seconds: true }), '1 Jan 2027, 00:00:02 IST');
  }
  assert.equal(formatDateTime('2026-12-31T18:29:59Z'), '31 Dec 2026, 23:59 IST');
});

test('calendar dates stay on that day without inventing a time, missing dates stay empty', () => {
  assert.equal(formatDateTime('2024-02-29'), '29 Feb 2024');
  assert.equal(daysAgo('2024-02-29'), '29 Feb 2024');
  for (const value of [null, undefined, '', 'unknown']) {
    for (const format of [formatDate, formatTime, formatDateTime, daysAgo]) {
      assert.equal(format(value), '—');
    }
  }
});

test('age reflects elapsed time across the Indian day boundary, with exact dates for older entries', () => {
  const now = Date.parse('2026-03-01T00:01:00+05:30');
  assert.equal(daysAgo('2026-02-28T23:59:00+05:30', now), '2m ago');
  assert.equal(daysAgo('2026-02-28T00:01:00+05:30', now), '1 day ago');
  assert.equal(daysAgo('2026-01-28T20:01:00Z', now), '29 Jan 2026');
});

test('weekday labels and counts use the same Indian date even around host DST transitions', () => {
  const records = [
    '2026-03-02T18:29:59.999Z', '2026-03-02T18:30:00.000Z',
    '2026-03-08T18:29:59.999Z', '2026-03-08T18:30:00.000Z',
    '2026-03-09T00:00:02+05:30', null,
  ].map(applied_at => ({ applied_at }));
  const week = dailyApplications(records, new Date('2026-03-08T18:30:03Z'));
  assert.deepEqual(week.map(entry => entry.count), [1, 0, 0, 0, 0, 1, 2]);
  assert.deepEqual(week[0], { label: 'Tue', date: '3 Mar 2026', count: 1 });
  assert.deepEqual(week[6], { label: 'Mon', date: '9 Mar 2026', count: 2 });
});
