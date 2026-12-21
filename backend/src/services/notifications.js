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
    `SELECT u.id,u.email,a.applied_at,n.status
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
    await sendEmail(app, {
      to: recipient.email, accountId: recipient.id, subject, text, idempotencyKey: 'application/' + notice.event_id,
    });
  } catch {
    // Provider diagnostics can contain personal data. Keep only the outcome.
    await finish(notice, 'failed');
    return true;
  }
  await finish(notice, 'sent');
  return true;
}

// Only the next deadline matters. Compute relative delays on PostgreSQL's
// clock to avoid skew between the application host and the database.
async function deadlines() {
  const { rows: [next] } = await pool.query(
    `SELECT
       ceil(1000 * extract(epoch FROM (
         (SELECT min(due_at) FROM application_notices WHERE due_at IS NOT NULL)
           - statement_timestamp())))::float8 AS mail,
       ceil(1000 * extract(epoch FROM (
         (SELECT min(due_at) FROM resume_objects WHERE due_at IS NOT NULL)
           - statement_timestamp())))::float8 AS cleanup`
  );
  return next;
}

const workers = new WeakMap();
const outageDelays = [5000, 30000, 120000];
const recoveryGap = 5 * 60_000;

function wakeNotifications(app) {
  workers.get(app)?.wake();
}

function wakeOnTraffic(app) {
  const worker = workers.get(app);
  if (!worker) return;
  const now = Date.now();
  const gap = now - worker.lastRequest;
  worker.lastRequest = now;
  if (gap >= recoveryGap || now >= worker.recoverAt) worker.wake();
}

// The database is the durable queue. A wake is a hint to re-read it after a
// commit, not permission to send mail or delete an object. Claims still check
// the current state and acquire their own leases.
function startNotifications(app, {
  readDeadlines = deadlines,
  mail = deliverNext,
  cleanup = app => require('./resumeObjects').cleanupNext(app),
} = {}) {
  if (workers.has(app)) return workers.get(app).stop;

  const queues = { mail, cleanup };
  let stopped = false;
  let running = false;
  let changed = false;
  let failures = 0;
  let timer;

  function wake() {
    if (stopped) return;
    worker.recoverAt = Infinity;
    if (running) {
      changed = true;
      return;
    }
    clearTimeout(timer);
    running = true;
    queueMicrotask(run);
  }

  async function run() {
    if (stopped) return;
    let delay;
    try {
      changed = false;
      let next = await readDeadlines();
      const ready = Object.keys(queues).filter(key => next[key] !== null && next[key] <= 0);
      let progressed = false;
      // Handle at most one item from each ready queue per turn. A failed
      // cleanup must not block a receipt, and vice versa.
      for (const key of ready) {
        if (stopped) return;
        try {
          if (await queues[key](app)) progressed = true;
        } catch {
          console.error('Background queue operation failed.');
        }
      }
      if (stopped) return;
      if (ready.length) {
        // All prior wakes are visible to this new read. Concurrent commits
        // during the read set changed again and get another turn.
        changed = false;
        next = await readDeadlines();
      }
      const times = Object.values(next).filter(ms => ms !== null);
      // A locked row in one queue must not hide a future deadline in the
      // other, even if we have exhausted our automatic recovery attempts.
      const future = Math.min(...times.filter(ms => ms > 0));
      const overdue = times.some(ms => ms <= 0);
      if (!overdue || progressed) failures = 0;
      const retry = overdue ? (progressed ? 1000 : outageDelays[failures++]) : undefined;
      delay = Math.min(future, retry ?? Infinity);
    } catch {
      console.error('Background queues unavailable.');
      // Bound retries during an outage. A later write, restart or request
      // can still recover the durable work.
      delay = outageDelays[failures++];
    } finally {
      running = false;
      if (!stopped) {
        // Let a future request retry stranded work even under steady traffic.
        // This costs no idle queries and preserves the other queue's timer.
        if (failures > outageDelays.length) worker.recoverAt = Date.now() + recoveryGap;
        if (changed) wake();
        else if (Number.isFinite(delay)) timer = setTimeout(wake, Math.min(delay, 2_147_483_647)).unref();
      }
    }
  }

  function stop() {
    if (stopped) return;
    stopped = true;
    clearTimeout(timer);
    workers.delete(app);
  }

  const worker = { wake, stop, lastRequest: Date.now(), recoverAt: Infinity };
  workers.set(app, worker);
  wake();
  return stop;
}

module.exports = { deliverNext, startNotifications, wakeNotifications, wakeOnTraffic };
