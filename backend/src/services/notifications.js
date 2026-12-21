const pool = require('../db/pool');
const { sendEmail } = require('./mailer');

const retryMinutes = [1, 5, 15, 60];
const statusLabel = { applied: 'Applied', reviewing: 'Reviewing', selected: 'Selected', rejected: 'Rejected' };

// A lease survives a process crash. Never hold a database connection while
// waiting for the provider. Every attempt for an event uses the same mail key.
async function claim() {
  const { rows } = await pool.query(
    `WITH next AS (
       SELECT application_id, kind, attempts=5 OR created_at <= now()-interval '12 hours' AS exhausted
         FROM application_notices WHERE due_at <= now()
        ORDER BY due_at,kind DESC LIMIT 1 FOR UPDATE SKIP LOCKED
     )
     UPDATE application_notices n
        SET attempts=least(n.attempts+1,5), last_attempt_at=now(), due_at=now()+interval '2 minutes'
       FROM next WHERE n.application_id=next.application_id AND n.kind=next.kind
     RETURNING n.application_id,n.kind,n.event_id,n.attempts,next.exhausted`
  );
  return rows[0];
}

// An in-flight attempt must never overwrite a newer status or a reclaimed lease.
async function finish(notice, outcome) {
  const retry = outcome === 'failed' && !notice.exhausted ? retryMinutes[notice.attempts-1] : null;
  await pool.query(
    `UPDATE application_notices
        SET outcome=$5, due_at=now()+$6::int * interval '1 minute'
      WHERE application_id=$1 AND kind=$2 AND event_id=$3 AND attempts=$4 AND outcome IS NULL`,
    [notice.application_id, notice.kind, notice.event_id, notice.attempts, retry ? null : outcome, retry ?? null]
  );
}

async function deliverNext(app) {
  const notice = await claim();
  if (!notice) return false;
  if (notice.exhausted) {
    // Stop before the provider's idempotency window expires, even after downtime.
    await finish(notice, 'failed');
    return true;
  }
  // Resolve the current recipient immediately before dispatch. No résumé,
  // cover letter, company, job title or other user-controlled text is mailed.
  const { rows: [recipient] } = await pool.query(
    `SELECT u.email,a.applied_at,n.status
       FROM application_notices n JOIN applications a ON a.id=n.application_id
       JOIN approved_jobs j ON j.id=a.job_id
       JOIN users u ON u.id=a.seeker_id JOIN profiles p ON p.id=u.id
      WHERE n.application_id=$1 AND n.kind=$2 AND n.event_id=$3 AND n.attempts=$4
        AND n.outcome IS NULL AND (n.kind='submitted' OR a.status=n.status)
        AND p.role='seeker' AND u.disabled_at IS NULL AND u.email=u.verified_email
        AND n.recipient_digest=sha256(convert_to(u.email,'UTF8'))`,
    [notice.application_id, notice.kind, notice.event_id, notice.attempts]
  );
  if (!recipient) {
    await finish(notice, 'skipped');
    return true;
  }

  const received = notice.kind === 'submitted';
  const subject = received ? 'HireOnyx application received' : 'HireOnyx application update';
  const submitted = recipient.applied_at?.toUTCString();
  // Only the public origin belongs in mail, even if the deployment URL
  // contains a preview path, credentials or a query parameter.
  const { origin } = new URL(process.env.FRONTEND_URL || 'http://localhost:5173');
  const text = [
    received ? 'We received your application.' : 'Your application status changed to ' + statusLabel[recipient.status] + '.',
    submitted ? 'Submitted on ' + submitted + '.' : '',
    '',
    'Sign in to My Applications to review the role and its current status.',
    origin + '/dashboard',
    '',
    'Never send money or login codes to a recruiter.',
  ].join('\n');

  try {
    await sendEmail(app, { to: recipient.email, subject, text, idempotencyKey: 'application/' + notice.event_id });
  } catch {
    // Provider diagnostics can contain personal data. Keep only the outcome.
    await finish(notice, 'failed');
    return true;
  }
  await finish(notice, 'sent');
  return true;
}

function startNotifications(app) {
  let stopped = false;
  let timer;
  async function poll() {
    let processed = false;
    try {
      processed = await deliverNext(app);
    } catch {
      console.error('Application notification worker unavailable.');
    }
    if (!stopped) timer = setTimeout(poll, processed ? 1000 : 5000).unref();
  }
  poll();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

module.exports = { deliverNext, startNotifications };
