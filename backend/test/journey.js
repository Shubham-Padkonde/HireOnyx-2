// Run from backend/ after npm ci in both packages. The React app talks to
// a real, loopback-only API on an ephemeral port and an isolated test schema.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { resolve } = require('node:path');
const { integration, apiUrl, pool, signup } = require('./helpers');
const assert = require('node:assert/strict');

if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL first.');
integration('React, Express and PostgreSQL complete the recruiter, reviewer and applicant journey', async () => {
  const reviewer = await signup('recruiter');
  await pool.query('INSERT INTO reviewers (user_id) VALUES ($1)', [reviewer.profile.id]);
  const cwd = resolve(__dirname, '../../frontend');
  try {
    await promisify(execFile)(process.execPath, [
      'node_modules/vitest/vitest.mjs', 'run', '--environment', 'jsdom', 'journey.test.jsx',
    ], {
      cwd, timeout: 90000,
      env: {
        PATH: process.env.PATH, NODE_ENV: 'test', VITE_BACKEND_URL: apiUrl(),
        TEST_REVIEWER: reviewer.profile.email, TEST_PASSWORD: reviewer.password,
      },
    });
  } catch (err) {
    console.error(err.stdout, err.stderr);
    throw new Error('The integrated UI test failed.');
  }
  const result = await pool.query('SELECT status, resume_text FROM applications');
  assert.deepEqual(result.rows, [{ status: 'reviewing', resume_text: 'Fictional React developer' }]);
  assert.equal((await pool.query('SELECT FROM review_events')).rowCount, 2);
  assert.equal((await pool.query('SELECT FROM ai_daily_usage')).rowCount, 0);
});
