if (require.main === module) require('dotenv').config({ quiet: true });
const { randomUUID } = require('node:crypto');
const { setTimeout: sleep } = require('node:timers/promises');
const { encryptResume } = require('../services/resumeStorage');
const { withResumeObject, readObject } = require('../services/resumeObjects');
const { transport } = require('../services/mailer');
const pool = require('./pool');
const { isTransientConnection } = require('./transient');

// The single-service launcher accepts a Render-generated key instead of the
// API-only hex setting. Use its exact validation for the operator CLIs too.
function configureCheckEnvironment(env) {
  if (env.RESUME_KEY_BASE64 === undefined) return;
  const { configureOrigin, configureResumeKey } = require('../../serve-public');
  configureOrigin(env);
  configureResumeKey(env);
}

// Refuse to serve traffic with an owner, the default Neon admin role, stale
// application grants or an unmigrated database. Never log the connection URL.
async function checkRuntime(db = pool, env = process.env) {
  // Validate an invited deployment against the configured accounts, not the
  // database name. Stripping STAGING_* alone must never open that database to
  // public traffic or start workers on the wrong set of applications.
  const invites = env.STAGING_TEST_USERS === undefined ? [] : transport(env)?.testUsers;
  if (!invites) throw new Error('Check the invited staging mail configuration.');
  const values = [invites.map(user => user.id), invites.map(user => user.email),
    invites.map(user => user.role === 'candidate' ? 'seeker' : 'recruiter')];
  const { rows: [role] } = await db.query({ query_timeout: 10_000, values, text: `
    SELECT NOT (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls OR rolreplication)
      AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.rolname='neon_superuser'
                        AND pg_has_role(current_user, r.oid, 'MEMBER'))
      AND NOT has_schema_privilege(current_user, current_schema(), 'CREATE')
      AND NOT has_any_column_privilege(current_user, 'reviewers', 'INSERT')
      AND NOT has_column_privilege(current_user, 'reviewers', 'user_id', 'UPDATE')
      AND NOT has_table_privilege(current_user, 'reviewers', 'DELETE,TRUNCATE')
      AND NOT EXISTS (
        SELECT FROM (VALUES ('review_events'), ('account_events'), ('admin_access_events')) AS history(name)
        WHERE has_any_column_privilege(current_user, history.name, 'UPDATE')
           OR has_table_privilege(current_user, history.name, 'DELETE,TRUNCATE')
      )
      AND NOT has_column_privilege(current_user, 'profiles', 'role', 'UPDATE')
      AND NOT has_column_privilege(current_user, 'profiles', 'email', 'UPDATE')
      AND NOT has_column_privilege(current_user, 'profiles', 'id', 'UPDATE')
      AND NOT has_column_privilege(current_user, 'users', 'id', 'UPDATE')
      AND NOT has_table_privilege(current_user, 'profiles', 'DELETE,TRUNCATE')
      AND NOT has_table_privilege(current_user, 'users', 'DELETE,TRUNCATE')
      AND NOT has_column_privilege(current_user, 'users', 'email', 'UPDATE')
      AND has_column_privilege(current_user, 'users', 'verified_email', 'INSERT')
      AND has_column_privilege(current_user, 'signup_challenges', 'code_digest', 'UPDATE')
      AND has_table_privilege(current_user, 'signup_challenges', 'DELETE')
      AND has_column_privilege(current_user, 'signup_email_usage', 'sends', 'UPDATE')
      AND has_column_privilege(current_user, 'users', 'login_attempts', 'UPDATE')
      AND has_column_privilege(current_user, 'users', 'login_window_started_at', 'UPDATE')
      AND NOT has_column_privilege(current_user, 'applications', 'resume_pdf', 'INSERT,UPDATE')
      AND NOT has_column_privilege(current_user, 'applications', 'resume_text', 'INSERT,UPDATE')
      AND has_column_privilege(current_user, 'applications', 'decided_at', 'SELECT')
      AND NOT has_column_privilege(current_user, 'applications', 'decided_at', 'UPDATE')
      AND has_column_privilege(current_user, 'applications', 'job_revision', 'INSERT')
      AND has_column_privilege(current_user, 'job_reports', 'job_revision', 'INSERT')
      AND has_column_privilege(current_user, 'public_jobs', 'revision', 'SELECT')
      AND has_table_privilege(current_user, 'write_receipts', 'SELECT')
      AND has_table_privilege(current_user, 'write_receipts', 'DELETE')
      AND has_column_privilege(current_user, 'write_receipts', 'fingerprint', 'INSERT')
      AND has_column_privilege(current_user, 'write_receipts', 'request_key', 'INSERT')
      AND has_column_privilege(current_user, 'write_receipts', 'result_id', 'INSERT')
      AND NOT has_any_column_privilege(current_user, 'write_receipts', 'UPDATE')
      AND NOT has_column_privilege(current_user, 'write_receipts', 'created_at', 'INSERT')
      AND NOT has_table_privilege(current_user, 'write_receipts', 'TRUNCATE')
      AND has_table_privilege(current_user, 'saved_jobs', 'SELECT')
      AND has_column_privilege(current_user, 'saved_jobs', 'seeker_id', 'INSERT')
      AND has_column_privilege(current_user, 'saved_jobs', 'job_id', 'INSERT')
      AND has_table_privilege(current_user, 'saved_jobs', 'DELETE')
      AND NOT has_any_column_privilege(current_user, 'saved_jobs', 'UPDATE')
      AND NOT has_column_privilege(current_user, 'saved_jobs', 'created_at', 'INSERT')
      AND NOT has_table_privilege(current_user, 'saved_jobs', 'TRUNCATE')
      AND has_column_privilege(current_user, 'applications', 'resume_object_id', 'INSERT')
      AND has_column_privilege(current_user, 'resume_objects', 'phase', 'UPDATE')
      AND has_table_privilege(current_user, 'resume_objects', 'DELETE')
      AND has_column_privilege(current_user, 'application_notices', 'due_at', 'UPDATE')
      AND CASE WHEN cardinality($1::uuid[]) = 0 THEN
        NOT EXISTS (SELECT FROM users WHERE lower(btrim(email)) LIKE '%@hireonyx.test')
      ELSE
        NOT EXISTS (
          SELECT FROM unnest($1::uuid[], $2::text[], $3::text[]) AS expected(id,email,role)
          WHERE NOT EXISTS (
            SELECT FROM users u JOIN profiles p USING (id)
            WHERE u.id=expected.id AND u.email=expected.email
              AND p.email=expected.email AND p.role=expected.role
          )
        )
      END AS ready
    FROM pg_roles WHERE rolname=current_user
  ` });
  if (role?.ready !== true) throw new Error('Check the restricted API login, runtime grants and database isolation.');
}

// The preflight SELECT is safe to repeat. Never replay application requests.
async function waitForRuntime(db = pool, pause = sleep) {
  const delays = [1_000, 3_000];
  for (let attempt = 0; ; attempt++) {
    try {
      return await checkRuntime(db);
    } catch (error) {
      if (!isTransientConnection(error) || attempt >= delays.length) throw error;
      console.warn('Database temporarily unavailable during startup. Retrying the readiness check.');
      await pause(delays[attempt]);
    }
  }
}

// Explicit operator check only. No real document, account, email or listing.
// A failed verification leaves a durable cleanup intent for the server.
async function checkBucket(app) {
  const row = { id: randomUUID(), job_id: randomUUID(), seeker_id: randomUUID() };
  const sealed = encryptResume(app.locals.resumeKey, row, Buffer.from('HireOnyx storage check'));
  await withResumeObject(app, row.id, sealed, async id => {
    if (!(await readObject(app, id)).equals(sealed)) throw new Error('Unexpected storage response.');
    await app.locals.resumeBucket.remove(id);
    await pool.query("DELETE FROM resume_objects WHERE id=$1 AND phase='staging'", [id]);
  });
}

if (require.main === module) {
  (async () => {
    if (process.env.NODE_ENV !== 'production') throw new Error();
    configureCheckEnvironment(process.env);
    const app = require('../../server').createApp();
    try {
      console.log('Checking the runtime login and schema.');
      await waitForRuntime();
      console.log('Checking private storage with one temporary encrypted object.');
      await checkBucket(app);
      console.log('Checks passed. Provider delivery and existing file keys require separate verification.');
    } finally { await app.locals.closeServices(); }
  })().catch(() => {
    console.error('Hosting check failed. Verify production settings, grants and bucket access in LAUNCH.md.');
    process.exitCode = 1;
  }).finally(() => pool.end());
}

module.exports = { checkRuntime, waitForRuntime, checkBucket, configureCheckEnvironment };
