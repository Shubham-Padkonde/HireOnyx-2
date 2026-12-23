const test = require('node:test');
const assert = require('node:assert/strict');
const { randomBytes, randomUUID } = require('node:crypto');
const { loadResumeKey, encryptResume, decryptResume } = require('../src/services/resumeStorage');
const { resume } = require('./pdf-fixtures');

process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = randomBytes(32).toString('hex');
process.env.DATABASE_URL = 'postgresql://localhost/hireonyx_test';

test('startup requires a stable independent PDF key', () => {
  const { createApp } = require('../server');
  for (const value of ['', 'bad', '0'.repeat(64), 'x'.repeat(64), process.env.JWT_SECRET.toUpperCase()]) {
    process.env.RESUME_ENCRYPTION_KEY = value;
    assert.throws(createApp, /RESUME_ENCRYPTION_KEY/);
  }
  process.env.RESUME_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  assert.equal(createApp().locals.resumeKey.symmetricKeySize, 32);
});

test('sealing uses fresh nonces and authenticates all three IDs, file data and key', () => {
  const row = { id: randomUUID(), job_id: randomUUID(), seeker_id: randomUUID() };
  process.env.RESUME_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  const key = loadResumeKey();
  const sealed = encryptResume(key, row, resume);
  assert(!sealed.equals(encryptResume(key, row, resume)));
  assert(!sealed.includes('Private fictional'));
  const saved = { ...row, resume_pdf: sealed };
  assert.deepEqual(decryptResume(loadResumeKey(), saved), resume);
  for (const field of Object.keys(row)) {
    assert.throws(() => decryptResume(key, { ...saved, [field]: randomUUID() }));
  }
  for (const offset of [0, 1, 13, sealed.length - 1]) {
    const copy = Buffer.from(sealed);
    copy[offset] ^= 1;
    assert.throws(() => decryptResume(key, { ...row, resume_pdf: copy }));
  }
  process.env.RESUME_ENCRYPTION_KEY = randomBytes(32).toString('hex');
  assert.throws(() => decryptResume(loadResumeKey(), saved));
});
