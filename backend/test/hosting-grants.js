// Standalone restricted-login check. Run alongside the other disposable
// PostgreSQL tests with --test-concurrency=1, never against a live service.
const test = require('node:test');
const assert = require('node:assert/strict');
const { disposableDatabase } = require('./disposable-pg');

test('readiness requires the saved-job grants independently and recovers after regrant', async () => {
  await disposableDatabase({
    seed: async db => db,
    async verify(_root, owner) {
      const pool = require('../src/db/pool');
      const { checkRuntime } = require('../src/db/check-hosting');
      try {
        await checkRuntime(pool);
        // Execute each change in its own committed statement so the other
        // connection sees the actual effective role privileges.
        for (const grant of ['SELECT', 'INSERT (seeker_id)', 'INSERT (job_id)', 'DELETE']) {
          await owner.query('REVOKE ' + grant + ' ON saved_jobs FROM hireonyx_runtime');
          await assert.rejects(checkRuntime(pool), /restricted API login/, grant);
          await owner.query('GRANT ' + grant + ' ON saved_jobs TO hireonyx_runtime');
          await checkRuntime(pool);
        }
      } finally {
        await pool.end();
      }
    },
  });
});
