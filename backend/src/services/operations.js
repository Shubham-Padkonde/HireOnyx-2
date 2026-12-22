const { isMailbox, sendEmail, transport } = require('./mailer');

// One consistent snapshot. Aggregate inside PostgreSQL so no account, listing,
// contact detail, code, Resume reference or free text leaves the database.
const snapshot = `
  SELECT * FROM
    (SELECT
      count(*) FILTER (WHERE due_at <= statement_timestamp() - interval '10 minutes')::int AS cleanup_overdue,
      count(*) FILTER (WHERE attempts >= 3)::int AS cleanup_retries
     FROM resume_objects WHERE due_at IS NOT NULL) cleanup
  CROSS JOIN
    (SELECT
      count(*) FILTER (WHERE due_at <= statement_timestamp() - interval '10 minutes')::int AS mail_overdue,
      count(*) FILTER (WHERE attempts >= 3 AND outcome IS NULL)::int AS mail_retries,
      count(*) FILTER (WHERE outcome = 'failed' AND
        created_at >= statement_timestamp() - interval '24 hours')::int AS mail_failed
     FROM application_notices) mail
  CROSS JOIN
    (SELECT count(*)::int AS login_windows
     FROM users WHERE login_attempts >= 8
       AND login_window_started_at > statement_timestamp() - interval '5 minutes') signins
  CROSS JOIN
    (SELECT
      count(*) FILTER (WHERE action = 'login_failed')::int AS admin_failures,
      count(*) FILTER (WHERE action = 'rate_limited')::int AS admin_limits
     FROM admin_access_events WHERE created_at >= statement_timestamp() - interval '15 minutes') access
  CROSS JOIN
    (SELECT
      count(*) FILTER (WHERE action IN ('company_verified','job_approved'))::int AS approvals,
      count(*) FILTER (WHERE action IN ('company_rejected','job_rejected'))::int AS rejections,
      count(*) FILTER (WHERE action IN ('company_revoked','job_revoked'))::int AS revocations
     FROM review_events WHERE created_at >= statement_timestamp() - interval '15 minutes') decisions
  CROSS JOIN
    (SELECT count(*)::int AS reports_overdue
     FROM job_reports WHERE status = 'pending'
       AND created_at <= statement_timestamp() - interval '24 hours') reports`;

// Low-volume demo defaults, never a basis for automatic moderation.
const thresholds = {
  cleanup_overdue: 1, cleanup_retries: 1,
  mail_overdue: 1, mail_retries: 1, mail_failed: 1,
  login_windows: 1, admin_failures: 5, admin_limits: 1,
  approvals: 12, rejections: 8, revocations: 3, reports_overdue: 1,
};

async function inspectOperations(db) {
  const { rows: [row] } = await db.query(snapshot);
  const counts = {};
  const alerts = [];
  for (const [name, minimum] of Object.entries(thresholds)) {
    const count = row?.[name];
    if (!Number.isSafeInteger(count) || count < 0) throw new Error('Invalid monitoring result.');
    counts[name] = count;
    if (count >= minimum) alerts.push(name);
  }
  return { counts, alerts };
}

function operatorMailbox(env = process.env) {
  const config = transport(env);
  const to = env.OPERATIONS_ALERT_TO ?? (config?.testUsers ? config.stagingTo : undefined);
  if (config?.name !== 'resend' || !isMailbox(to) ||
      (config.stagingTo && config.stagingTo !== to)) throw new Error('Check alert configuration.');
  return to;
}

// Keep content identical across repeated invocations within the UTC hour.
// Resend deduplicates the key. Counts and diagnostics stay in the private CLI.
async function checkOperations(db, { notify = false, app = {} } = {}) {
  const to = notify && operatorMailbox();
  const report = await inspectOperations(db);
  if (!notify || !report.alerts.length) return { ...report, notification: 'none' };
  const scope = process.env.STAGING_EMAIL_TO ? 'staging' : 'live';
  try {
    await sendEmail(app, {
      to,
      subject: 'HireOnyx ' + scope + ' operations need review',
      text: 'A monitoring threshold was reached. Check the operator log and follow OPERATIONS.md.',
      idempotencyKey: 'operations/' + scope + '/' + Math.floor(Date.now() / 3_600_000),
    });
    return { ...report, notification: 'accepted' };
  } catch {
    // Preserve the report when email delivery is itself affected.
    return { ...report, notification: 'failed' };
  }
}

module.exports = { checkOperations, inspectOperations, operatorMailbox };
