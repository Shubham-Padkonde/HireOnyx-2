const test = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID, randomBytes, createSecretKey } = require('node:crypto');
const { verifyRestoredFiles, recoveredKey } = require('../src/db/check-restore');
const { encryptResume } = require('../src/services/resumeStorage');
const { resume } = require('./pdf-fixtures');

test('recovery accepts the original Render key format or hex, rejects ambiguity and preserves inputs', () => {
  const raw = randomBytes(32);
  const encoded = Object.freeze({ RESUME_KEY_BASE64: raw.toString('base64') });
  const hex = { RESUME_ENCRYPTION_KEY: raw.toString('hex') };
  assert.ok(recoveredKey(encoded).equals(recoveredKey(hex)));
  for (const env of [
    {}, { ...encoded, ...hex }, { ...encoded, JWT_SECRET: encoded.RESUME_KEY_BASE64 },
    { RESUME_KEY_BASE64: Buffer.alloc(32).toString('base64') },
    { RESUME_KEY_BASE64: encoded.RESUME_KEY_BASE64.slice(0, -1) },
  ]) assert.throws(() => recoveredKey(env));
});

test('restore check rejects missing links and limits object reads before touching the bucket', async () => {
  const row = { id: randomUUID(), resume_object_id: randomUUID(), byte_count: 8_000_000 };
  for (const rows of [[], [{ ...row, id: null }], [{ ...row, byte_count: null }], Array(5).fill(row)]) {
    const get = () => assert.fail('No object transfer expected');
    await assert.rejects(verifyRestoredFiles({ query: async () => ({ rows }) }, { get }, null, rows.length || 1), /inventory/);
  }
});

test('restore checks authenticate the PDF and count failures without returning document details', async () => {
  const row = { id: randomUUID(), job_id: randomUUID(), seeker_id: randomUUID(), resume_object_id: randomUUID() };
  const key = createSecretKey(randomBytes(32));
  const valid = encryptResume(key, row, resume);
  row.byte_count = valid.length;
  const db = { query: async () => ({ rows: [row] }) };
  const invalid = [
    valid.subarray(0, -1),
    encryptResume(key, { ...row, id: randomUUID() }, resume),
    encryptResume(key, row, Buffer.alloc(resume.length)),
    encryptResume(createSecretKey(randomBytes(32)), row, resume),
  ];
  for (const data of invalid) {
    assert.deepEqual(await verifyRestoredFiles(db, { get: async () => data }, key, 1), { expected: 1, verified: 0, failed: 1 });
  }
  assert.deepEqual(await verifyRestoredFiles(db, { get: async () => valid }, key, 1), { expected: 1, verified: 1, failed: 0 });
});
