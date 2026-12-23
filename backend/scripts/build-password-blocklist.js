// Offline maintenance only. Source, license and update steps in PASSWORD_SCREENING.md.
const { createHash, hash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { gunzipSync } = require('node:zlib');
const { minimumLength, normalizeForScreening } = require('../src/services/passwordScreening');

const source = readFileSync(0);
const expected = '3c1baed62596de36860824eb3f436d5932d37ca8b06e59df78f5a44ec175afe4';
if (createHash('sha256').update(source).digest('hex') !== expected) {
  throw new Error('Expected the reviewed Django common-passwords.txt.gz snapshot on stdin.');
}

// All shorter normalized values are already rejected by the length policy.
const entries = gunzipSync(source, { maxOutputLength: 2 * 1024 * 1024 })
  .toString('utf8').split(/\r?\n/).map(normalizeForScreening)
  .filter(value => [...value].length >= minimumLength).map(value => hash('sha256', value, 'hex'));
const unique = [...new Set(entries)].sort();
if (!unique.length) throw new Error('Empty password screening snapshot.');
writeFileSync(join(__dirname, '../src/services/password-blocklist.sha256'), unique.join('\n') + '\n');
console.log('Saved %d blocklist entries.', unique.length);
