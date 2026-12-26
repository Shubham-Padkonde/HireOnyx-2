// Standalone restricted-login check. Run alongside the other disposable
// PostgreSQL tests with --test-concurrency=1, never against a live service.
const test = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const assert = require('node:assert/strict');
const { disposableDatabase } = require('./disposable-pg');

test('saved-job upgrade creates restricted storage, preserves saves on replay and fails closed on excess grants', async () => {
  const sql = readFileSync(join(__dirname, '../src/db/upgrade-saved-jobs.sql'), 'utf8');
  await disposableDatabase({
    seed: async (owner, _root, users) => ({ owner, users }),
    async verify(_root, { owner, users }) {
      // Model the previous version inside this disposable, loopback-only cluster.
      await owner.query('DROP TABLE saved_jobs');
      await owner.query(sql);
      const { rows: [job] } = await owner.query(
        `INSERT INTO jobs(recruiter_id,company,title,location,type,description,requirements,skills_required)
         VALUES ($1,'Example Studio','Guide','Pune','full-time','Transit','Maps',ARRAY['CSS']) RETURNING id`,
        [users.recruiter]);
      const pair = [users.candidate, job.id];
      await owner.query('SET ROLE hireonyx_api');
      await owner.query('INSERT INTO saved_jobs (seeker_id,job_id) VALUES ($1,$2)', pair);
      await assert.rejects(owner.query('INSERT INTO saved_jobs (seeker_id,job_id) VALUES ($1,$2)', pair), { code:'23505' });
      await assert.rejects(owner.query('UPDATE saved_jobs SET created_at=now()'), { code:'42501' });
      await owner.query('RESET ROLE');
      await owner.query(sql);
      assert.equal((await owner.query('SELECT * FROM saved_jobs')).rowCount, 1);
      await owner.query('GRANT UPDATE ON saved_jobs TO hireonyx_runtime');
      await assert.rejects(owner.query(sql), /Check saved job indexes and runtime permissions/);
      await owner.query('ROLLBACK');
      await owner.query('REVOKE UPDATE ON saved_jobs FROM hireonyx_runtime');
      await owner.query('DELETE FROM jobs WHERE id=$1', [job.id]);
      assert.equal((await owner.query('SELECT * FROM saved_jobs')).rowCount, 0);
    },
  });
});

test('the receipt upgrade preserves older data, verifies existing objects and rolls back on excess grants', async () => {
  const sql = readFileSync(join(__dirname, '../src/db/upgrade-write-receipts.sql'), 'utf8');
  await disposableDatabase({
    seed: async (owner, _root, users) => ({ owner, users }),
    async verify(_root, { owner, users }) {
      // The preceding saved-jobs schema differs only by the receipt table.
      await owner.query('DROP TABLE write_receipts');
      const { rows: [job] } = await owner.query(
        `INSERT INTO jobs(recruiter_id,company,title,location,type,description,requirements)
         VALUES ($1,'Example Studio','Guide','Pune','full-time','Transit','Maps') RETURNING id`,
        [users.recruiter]);
      const pair = [users.candidate, job.id];
      await owner.query('INSERT INTO saved_jobs(seeker_id,job_id) VALUES ($1,$2)', pair);
      // An index name collision must roll back even the newly created table.
      await owner.query('CREATE INDEX idx_receipts_age ON saved_jobs(created_at)');
      await assert.rejects(owner.query(sql), /Check write receipt schema and indexes/);
      await owner.query('ROLLBACK');
      assert.equal((await owner.query("SELECT to_regclass('write_receipts') AS id")).rows[0].id, null);
      await owner.query('DROP INDEX idx_receipts_age');
      await owner.query(sql);

      const api = new (require('pg').Client)({ connectionString: process.env.DATABASE_URL });
      await api.connect();
      try {
        const record = [Buffer.alloc(32, 1), Buffer.alloc(32, 2), job.id];
        const insert = 'INSERT INTO write_receipts(request_key,fingerprint,result_id) VALUES ($1,$2,$3)';
        await api.query(insert, record);
        await owner.query(sql);
        assert.equal((await api.query('SELECT result_id FROM write_receipts')).rows[0].result_id, job.id);
        assert.equal((await api.query('SELECT FROM saved_jobs WHERE seeker_id=$1 AND job_id=$2', pair)).rowCount, 1);
        await assert.rejects(api.query(insert, record), { code:'23505' });
        await assert.rejects(api.query('UPDATE write_receipts SET result_id=NULL'), { code:'42501' });
        await assert.rejects(api.query('TRUNCATE write_receipts'), { code:'42501' });
        for (const [role, grant] of [
          ['hireonyx_runtime', 'INSERT (created_at)'], ['hireonyx_runtime', 'UPDATE (fingerprint)'],
          ['hireonyx_api', 'TRUNCATE'], ['hireonyx_api', 'INSERT'],
        ]) {
          const target = grant + ' ON write_receipts';
          await owner.query('GRANT ' + target + ' TO ' + role);
          await assert.rejects(owner.query(sql), /Check write receipt runtime permissions/);
          await owner.query('ROLLBACK');
          await owner.query('REVOKE ' + target + ' FROM ' + role);
        }
        await owner.query('REVOKE DELETE ON write_receipts FROM hireonyx_runtime');
        await assert.rejects(api.query('DELETE FROM write_receipts'), { code:'42501' });
        await owner.query(sql);
        assert.equal((await api.query('DELETE FROM write_receipts RETURNING result_id')).rows[0].result_id, job.id);
      } finally { await api.end(); }
    },
  });
});

test('readiness detects missing and excess grants on saved jobs and write receipts', async () => {
  const grants = readFileSync(join(__dirname, '../src/db/runtime-grants.sql'), 'utf8');
  await disposableDatabase({
    seed: async db => db,
    async verify(_root, owner) {
      const pool = require('../src/db/pool');
      const { checkRuntime } = require('../src/db/check-hosting');
      try {
        await checkRuntime(pool);
        const request = [Buffer.alloc(32, 7), Buffer.alloc(32, 13), require('node:crypto').randomUUID()];
        const insert = 'INSERT INTO write_receipts(request_key, fingerprint, result_id) VALUES ($1,$2,$3)';
        await pool.query(insert, request);
        await assert.rejects(pool.query(insert, request), { code: '23505' });
        await assert.rejects(pool.query('UPDATE write_receipts SET created_at=now()'), { code: '42501' });
        const removed = await pool.query('DELETE FROM write_receipts WHERE request_key=$1 RETURNING result_id', [request[0]]);
        assert.equal(removed.rows[0].result_id, request[2]);

        for (const grant of ['SELECT', 'DELETE', 'INSERT (fingerprint)', 'INSERT (request_key)', 'INSERT (result_id)']) {
          await owner.query('REVOKE ' + grant + ' ON write_receipts FROM hireonyx_runtime');
          await assert.rejects(checkRuntime(pool), /restricted API login/, grant);
          await owner.query('GRANT ' + grant + ' ON write_receipts TO hireonyx_runtime');
          await checkRuntime(pool);
        }
        for (const grant of ['UPDATE (fingerprint)', 'INSERT (created_at)', 'TRUNCATE']) {
          await owner.query('GRANT ' + grant + ' ON write_receipts TO hireonyx_runtime');
          await assert.rejects(checkRuntime(pool), /restricted API login/, grant);
          await assert.rejects(owner.query(grants), /Check write receipt runtime permissions/, grant);
          await owner.query('ROLLBACK');
          await owner.query('REVOKE ' + grant + ' ON write_receipts FROM hireonyx_runtime');
          await checkRuntime(pool);
        }
        // Execute each change in its own committed statement so the other
        // connection sees the actual effective role privileges.
        for (const grant of ['SELECT', 'INSERT (seeker_id)', 'INSERT (job_id)', 'DELETE']) {
          await owner.query('REVOKE ' + grant + ' ON saved_jobs FROM hireonyx_runtime');
          await assert.rejects(checkRuntime(pool), /restricted API login/, grant);
          await owner.query('GRANT ' + grant + ' ON saved_jobs TO hireonyx_runtime');
          await checkRuntime(pool);
        }
        // Check the inherited role and the actual login. A direct table-wide
        // INSERT also permits supplying the database-managed timestamp.
        for (const [role, grant] of [
          ['hireonyx_runtime', 'UPDATE (job_id)'],
          ['hireonyx_runtime', 'INSERT (created_at)'],
          ['hireonyx_runtime', 'TRUNCATE'],
          ['hireonyx_api', 'INSERT'],
          ['hireonyx_api', 'UPDATE'],
        ]) {
          const target = grant + ' ON saved_jobs';
          await owner.query('GRANT ' + target + ' TO ' + role);
          await assert.rejects(checkRuntime(pool), /restricted API login/, grant);
          if (role === 'hireonyx_runtime') {
            await assert.rejects(owner.query(grants), /Check saved job runtime permissions/, grant);
            await owner.query('ROLLBACK');
          }
          await owner.query('REVOKE ' + target + ' FROM ' + role);
          await checkRuntime(pool);
        }
      } finally {
        await pool.end();
      }
    },
  });
});
