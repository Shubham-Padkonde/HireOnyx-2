const { test } = require('node:test');
const assert = require('node:assert/strict');
const { app, pool, integration } = require('./helpers');
const { checkRuntime, checkBucket } = require('../src/db/check-hosting');
const { cleanupNext } = require('../src/services/resumeObjects');

test('production configuration rejects owner credentials or an incomplete mail setup', t => {
  const env = process.env;
  t.after(() => { process.env = env; });
  const { createApp } = require('../server');
  process.env = { ...env, NODE_ENV: 'production', DATABASE_URL: 'postgres://restricted@localhost/test',
    FRONTEND_URL: 'https://app.example.test', ADMIN_DATABASE_URL: 'owner' };
  assert.throws(createApp, /owner credentials/);
  delete process.env.ADMIN_DATABASE_URL;
  assert.throws(createApp, /email sender/);
  process.env.EMAIL_PROVIDER = 'resend';
  process.env.RESEND_API_KEY = 're_fictional';
  process.env.RESEND_FROM = 'sender@example.test';
  delete process.env.RESUME_ENDPOINT;
  assert.throws(createApp, /private Railway bucket/);
});

integration('preflight rejects a database owner and verifies removal of the encrypted probe', async t => {
  await assert.rejects(checkRuntime(), /restricted API login/);
  const bucket = app().locals.resumeBucket;
  const put = t.mock.method(bucket, 'put');
  await checkBucket(app());
  assert.equal(put.mock.callCount(), 1);
  const [id, encrypted] = put.mock.calls[0].arguments;
  assert(!encrypted.includes('HireOnyx storage check'));
  await assert.rejects(bucket.get(id));
  assert.equal((await pool.query('SELECT FROM resume_objects')).rowCount, 0);
  const remove = t.mock.method(bucket, 'remove');
  remove.mock.mockImplementationOnce(async () => { throw new Error('Storage offline'); });
  await assert.rejects(checkBucket(app()));
  assert.equal((await pool.query("SELECT FROM resume_objects WHERE phase='deleting'")).rowCount, 1);
  assert.equal(await cleanupNext(app()), true);
  assert.equal((await pool.query('SELECT FROM applications')).rowCount, 0);
  assert.equal((await pool.query('SELECT FROM resume_objects')).rowCount, 0);
});
