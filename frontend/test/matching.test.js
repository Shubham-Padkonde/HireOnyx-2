import assert from 'node:assert/strict';
import test from 'node:test';
import { fileError, matchLabel, PAGE_SIZE } from '../src/lib/matching.js';

test('fake scores never replace a genuine zero or an unavailable result', () => {
  assert.equal(matchLabel({ matchScore: 0, aiAvailable: false }), 'Keyword match · 0%');
  assert.equal(matchLabel({ matchScore: 50, aiAvailable: false }), 'Keyword match · 50%');
  assert.equal(matchLabel({ matchScore: 74, aiAvailable: true }), 'AI + keyword match · 74%');
  assert.equal(matchLabel(undefined), 'Match unavailable');
  for (const matchScore of [null, NaN, -1, 101, '75']) {
    assert.equal(matchLabel({ matchScore }), 'Match unavailable');
  }
});

test('the visible page stays within the matching limit', () => {
  assert.ok(PAGE_SIZE > 0 && PAGE_SIZE <= 50);
});

test('PDF upload checks size and type before making a request', () => {
  const file = { name: 'test.PDF', type: 'application/pdf', size: 5 * 1024 * 1024 };
  assert.equal(fileError(file), '');
  assert.match(fileError({ ...file, size: file.size + 1 }), /5 MB/);
  assert.match(fileError({ ...file, size: 0 }), /empty/);
  assert.match(fileError({ ...file, name: 'report.pdf.txt' }), /PDF/);
  assert.match(fileError({ ...file, type: 'text/plain' }), /PDF/);
});
