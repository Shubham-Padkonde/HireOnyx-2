// Run from backend/ after npm ci in both packages. The React app talks to
// a real, loopback-only API on an ephemeral port and an isolated test schema.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { resolve, join } = require('node:path');
const { tmpdir } = require('node:os');
const { mkdtempSync, writeFileSync, rmSync } = require('node:fs');
const { integration, apiUrl, pool, signup, app, provision } = require('./helpers');
const assert = require('node:assert/strict');

if (!process.env.TEST_DATABASE_URL) throw new Error('Set TEST_DATABASE_URL first.');
integration('React, Express and PostgreSQL complete the recruiter, reviewer and applicant journey', async () => {
  const reviewer = await signup('seeker');
  const jobReviewer = await signup('seeker');
  const safetyReviewer = await signup('seeker');
  const third = await provision(safetyReviewer);
  const first = await provision(reviewer);
  const second = await provision(jobReviewer);
  const mailbox = mkdtempSync(join(tmpdir(), 'hireonyx-test-'));
  const letter = join(mailbox, 'code');
  app().locals.verificationMailer = {
    async sendMail({ to, text }) {
      assert.equal(to, 'owner@example.test');
      writeFileSync(letter, text.match(/\b\d{8}\b/)[0], { mode: 0o600 });
      return { accepted: [to] };
    },
  };
  const cwd = resolve(__dirname, '../../frontend');
  try {
    await promisify(execFile)(process.execPath, [
      'node_modules/vitest/vitest.mjs', 'run', '--environment', 'jsdom', 'journey.test.jsx',
    ], {
      cwd, timeout: 90000,
      env: {
        PATH: process.env.PATH, NODE_ENV: 'test', VITE_BACKEND_URL: apiUrl(),
        TEST_REVIEWER: reviewer.profile.email, TEST_PASSWORD: reviewer.password,
        TEST_OTP: first.generate(), TEST_JOB_OTP: second.generate(), TEST_LETTER: letter,
        TEST_SAFETY_REVIEWER: safetyReviewer.profile.email, TEST_SAFETY_PASSWORD: safetyReviewer.password,
        TEST_SAFETY_OTP: third.generate(),
        TEST_JOB_REVIEWER: jobReviewer.profile.email, TEST_JOB_PASSWORD: jobReviewer.password,
      },
    });
  } catch (err) {
    console.error(err.stdout, err.stderr);
    throw new Error('The integrated UI test failed.');
  } finally {
    rmSync(mailbox, { recursive: true, force: true });
  }
  assert.equal((await pool.query('SELECT FROM applications')).rowCount, 0);
  assert.equal((await pool.query('SELECT FROM review_events')).rowCount, 3);
  assert.deepEqual((await pool.query('SELECT status FROM job_reports')).rows, [{ status: 'revoked' }]);
  assert.equal((await pool.query('SELECT FROM public_jobs')).rowCount, 0);
  assert.equal((await pool.query('SELECT FROM ai_daily_usage')).rowCount, 0);
});
