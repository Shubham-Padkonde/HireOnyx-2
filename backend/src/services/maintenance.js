const { checkOperations, operatorMailbox } = require('./operations');

// No automatic deletion unless both an interval and an explicit mode are set.
function retentionPolicy(env) {
  const value = env.APPLICATION_RETENTION_DAYS;
  const mode = env.APPLICATION_RETENTION_MODE;
  // Keep the hosted policy in sync with the public notice. A stale environment
  // value must never change report-only review into automatic deletion.
  if (env.NODE_ENV === 'production') {
    if (env.STAGING_TEST_USERS !== undefined) {
      if (mode !== undefined || value !== undefined) {
        throw new Error('Invited installations use manual withdrawal only.');
      }
      return null;
    }
    if ((mode === undefined && value === undefined) || (mode === 'report' && value === '180')) {
      return { mode: 'report', days: 180 };
    }
    throw new Error('Public application retention requires a 180-day report without deletion.');
  }
  if (mode === undefined && value === undefined) return null;
  if (!['report', 'purge'].includes(mode) || !/^[1-9]\d{1,3}$/.test(value) ||
      Number(value) < 30 || Number(value) > 3650) {
    throw new Error('Configure a retention mode and a period between 30 and 3650 days.');
  }
  return { mode, days: Number(value) };
}

async function retainApplications(db, policy) {
  if (!policy) return null;
  const { mode, days } = policy;
  if (!Number.isInteger(days) || days < 30 || days > 3650 || !['report', 'purge'].includes(mode)) {
    throw new Error('Invalid retention settings.');
  }
  // Reopened, still-active and undated legacy records are never purged. A
  // withdrawal and a purge share the same transactional object cleanup path.
  const closed = `status IN ('selected','rejected') AND decided_at IS NOT NULL
    AND decided_at < statement_timestamp() - $1::int * interval '1 day'`;
  if (mode === 'report') {
    const { rows: [row] } = await db.query(`SELECT count(*)::int AS eligible FROM applications WHERE ${closed}`, [days]);
    return { ...row, removed: 0 };
  }
  const result = await db.query(
    `WITH candidates AS (
       SELECT id FROM applications WHERE ${closed}
       ORDER BY decided_at, id LIMIT 50 FOR UPDATE SKIP LOCKED
     ) DELETE FROM applications a USING candidates c WHERE a.id=c.id`, [days]);
  return { removed: result.rowCount };
}

// Triggered by ordinary traffic. No interval, no keep-alive and no idle DB
// queries. Independent uptime and missed-run checks are still needed.
function maintenance(app, db, env, { now = Date.now, inspect = checkOperations, log = console } = {}) {
  const policy = retentionPolicy(env);
  // A broken notification destination must not suppress the private snapshot.
  let notify = env.OPERATIONS_ALERT_TO !== undefined || Boolean(env.STAGING_TEST_USERS && env.STAGING_EMAIL_TO);
  if (notify) {
    try {
      operatorMailbox(env);
    } catch {
      notify = false;
      log.error('Invalid operations alert settings. Monitoring continues without email.');
    }
  }
  let next = 0;
  let busy = false;
  return async function run() {
    if (busy || now() < next) return;
    next = now() + 15 * 60_000;
    busy = true;
    if (env.NODE_ENV === 'production') {
      try {
        await db.query(`DELETE FROM write_receipts WHERE request_key IN (
          SELECT request_key FROM write_receipts WHERE created_at < now() - interval '24 hours'
          ORDER BY created_at LIMIT 1000)`);
      } catch { log.error('Submission receipt cleanup failed.'); }
    }
    if (env.NODE_ENV === 'production' && env.STAGING_TEST_USERS === undefined) {
      try {
        await require('./signupCodes').expireSignupCodes(db);
      } catch {
        log.error('Signup code cleanup failed.');
      }
    }
    try {
      const result = await retainApplications(db, policy);
      if (result?.removed) require('./notifications').wakeNotifications(app);
      if (result) log.info('Application retention', result);
    } catch {
      log.error('Application retention check failed.');
    }
    try {
      const report = await inspect(db, { app, notify });
      if (report.alerts.length) log.warn('HireOnyx operations need review', report);
    } catch {
      log.error('Operations check failed.');
    } finally {
      busy = false;
    }
  };
}

module.exports = { retentionPolicy, retainApplications, maintenance };
