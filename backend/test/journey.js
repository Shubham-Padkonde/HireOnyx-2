// Run from backend/ after npm ci in both packages. The React app talks to
// a real, loopback-only API on an ephemeral port and an isolated test schema.
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { resolve, join } = require('node:path');
const { tmpdir } = require('node:os');
const { mkdtempSync, writeFileSync, renameSync, rmSync } = require('node:fs');
const { integration, apiUrl, pool, signup, app, provision } = require('./helpers');
const assert = require('node:assert/strict');
const { startNotifications } = require('../src/services/notifications');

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
  // A slower CI run may span multiple 30-second authenticator windows.
  // Rotate test codes privately without sharing a seed with the browser.
  const authenticatorFile = join(mailbox, 'authenticators');
  function refreshCodes() {
    writeFileSync(authenticatorFile + '.tmp',
      JSON.stringify([first.generate(), second.generate(), third.generate()]), { mode: 0o600 });
    renameSync(authenticatorFile + '.tmp', authenticatorFile);
  }
  refreshCodes();
  const clock = setInterval(refreshCodes, 10000);
  const messages = [];
  app().locals.verificationMailer = {
    async sendMail({ to, subject, text }) {
      if (!['owner@example.test', 'applicant@example.test'].includes(to)) throw new Error('Unexpected recipient');
      messages.push({ to, subject });
      const code = text.match(/\b\d{8}\b/);
      if (code) {
        const suffix = to === 'owner@example.test' ? '' : subject.startsWith('Reset') ? '.reset' : '.candidate';
        writeFileSync(letter + suffix, code[0], { mode: 0o600 });
      }
      if (subject === 'HireOnyx application received') writeFileSync(letter + '.receipt', text);
      if (subject === 'HireOnyx application update') writeFileSync(letter + '.update', text);
      return { accepted: [to] };
    },
  };
  const stopWorker = startNotifications(app());
  const cwd = resolve(__dirname, '../../frontend');
  try {
    await promisify(execFile)(process.execPath, [
      'node_modules/vitest/vitest.mjs', 'run', '--environment', 'jsdom', 'journey.test.jsx',
    ], {
      cwd, timeout: 120000,
      env: {
        PATH: process.env.PATH, NODE_ENV: 'test', VITE_BACKEND_URL: apiUrl(),
        TEST_REVIEWER: reviewer.profile.email, TEST_PASSWORD: reviewer.password,
        TEST_AUTHENTICATORS: authenticatorFile, TEST_LETTER: letter,
        TEST_SAFETY_REVIEWER: safetyReviewer.profile.email, TEST_SAFETY_PASSWORD: safetyReviewer.password,
        TEST_JOB_REVIEWER: jobReviewer.profile.email, TEST_JOB_PASSWORD: jobReviewer.password,
      },
    });
  } catch (err) {
    console.error(err.stdout, err.stderr);
    throw new Error('The integrated UI test failed.');
  } finally {
    stopWorker();
    clearInterval(clock);
    rmSync(mailbox, { recursive: true, force: true });
  }
  assert.deepEqual(messages.map(({ to, subject }) => [to, subject]), [
    ['owner@example.test', 'Verify your HireOnyx recruiter email'],
    ['applicant@example.test', 'Verify your HireOnyx candidate email'],
    ['applicant@example.test', 'HireOnyx application received'],
    ['applicant@example.test', 'HireOnyx application update'],
    ['applicant@example.test', 'Reset your HireOnyx password'],
    ['applicant@example.test', 'Your HireOnyx password changed'],
  ]);
  assert.equal((await pool.query('SELECT FROM applications')).rowCount, 0);
  assert.equal((await pool.query('SELECT FROM review_events')).rowCount, 3);
  assert.deepEqual((await pool.query('SELECT status FROM job_reports')).rows, [{ status: 'revoked' }]);
  assert.equal((await pool.query('SELECT FROM public_jobs')).rowCount, 0);
  assert.equal((await pool.query('SELECT FROM ai_daily_usage')).rowCount, 0);
});
