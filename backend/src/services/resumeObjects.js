const { randomUUID } = require('node:crypto');
const pool = require('../db/pool');
const { wakeNotifications } = require('./notifications');

// Leave 10% headroom on Railway's 10 GB bucket or Neon's 5 GB project.
// Count unfinished writes and pending deletions. Other Neon branches or
// buckets share its project allowance and must be monitored separately.
const STORAGE_BUDGET = 9_000_000_000;
const NEON_STORAGE_BUDGET = 4_500_000_000;
class StorageUnavailable extends Error {
  constructor() { super('Private résumé storage is temporarily unavailable.'); }
}

async function reserve(applicationId, size, provider, signal) {
  const budget = provider === 'neon' ? NEON_STORAGE_BUDGET : STORAGE_BUDGET;
  const id = randomUUID();
  const db = await pool.connect();
  try {
    await db.query('BEGIN ISOLATION LEVEL READ COMMITTED');
    // Serialize just the quota calculation + reservation across API processes.
    // Use a fresh statement snapshot after the lock. No network calls to S3
    // inside this transaction.
    await db.query('SELECT pg_advisory_xact_lock(712381, 1)');
    signal?.throwIfAborted();
    const result = await db.query(
      `INSERT INTO resume_objects (id, application_id, byte_count)
       SELECT $1, $2, $3::int WHERE (SELECT coalesce(sum(byte_count),0) FROM resume_objects)
         + $3::int <= $4::bigint`, [id, applicationId, size, budget]
    );
    if (!result.rowCount) throw new StorageUnavailable();
    signal?.throwIfAborted();
    await db.query('COMMIT');
    return id;
  } catch (error) {
    await db.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    db.release();
  }
}

// The application's insert/upgrade trigger consumes a reservation atomically.
// If PUT times out, a short grace period lets a late remote write settle.
// An ambiguous database commit must never delete an already attached file.
async function withResumeObject(app, applicationId, sealed, attach, signal) {
  signal?.throwIfAborted();
  try {
    const { resumeBucket } = app.locals;
    const objectId = await reserve(applicationId, sealed.length, resumeBucket.provider, signal);
    if (signal?.aborted) {
      // Cancellation during COMMIT. No bytes have gone to the bucket yet.
      await pool.query("DELETE FROM resume_objects WHERE id=$1 AND phase='staging'", [objectId]);
      signal.throwIfAborted();
    }
    try {
      await resumeBucket.put(objectId, sealed, signal);
    } catch {
      // A cancelled PUT may have reached storage. Retain the cleanup deadline.
      throw new StorageUnavailable();
    }
    try {
      signal?.throwIfAborted();
      return await attach(objectId);
    } catch (error) {
      await pool.query(
        "UPDATE resume_objects SET phase='deleting', due_at=now() WHERE id=$1 AND phase='staging'",
        [objectId]
      ).catch(() => console.error('Deferred cleanup of an unfinished upload.'));
      throw error;
    }
  } finally {
    // A lost COMMIT acknowledgement can still leave a durable reservation.
    wakeNotifications(app);
  }
}

async function readObject(app, id, signal) {
  try {
    return await app.locals.resumeBucket.get(id, signal);
  } catch {
    throw new StorageUnavailable();
  }
}

async function cleanupNext(app) {
  // Expired uploads and withdrawals compete for one leased job. An already
  // linked object is protected even if an operator changed its due time.
  const { rows: [item] } = await pool.query(
    `WITH candidate AS (
       SELECT r.id FROM resume_objects r WHERE r.due_at <= now() AND r.phase <> 'live'
         AND NOT EXISTS (SELECT FROM applications a WHERE a.resume_object_id=r.id)
       ORDER BY r.due_at, r.id LIMIT 1 FOR UPDATE SKIP LOCKED
     )
     UPDATE resume_objects r SET phase='deleting', attempts=least(attempts+1,10),
       due_at=now()+interval '2 minutes'
     FROM candidate WHERE candidate.id=r.id RETURNING r.id, r.attempts, r.due_at::text AS lease`
  );
  if (!item) return false;
  // The retry counter saturates at ten. Fence both outcomes by the actual
  // lease deadline, preserving PostgreSQL's microseconds across the round trip.
  const lease = [item.id, item.lease];
  try {
    await app.locals.resumeBucket.remove(item.id);
  } catch {
    const minutes = [1, 5, 15, 60, 360][item.attempts - 1] ?? 1440;
    await pool.query(
      `UPDATE resume_objects SET due_at=now()+$3::int * interval '1 minute'
       WHERE id=$1 AND phase='deleting' AND due_at=$2`,
      [...lease, minutes]
    );
    console.error('Private file deletion deferred.');
    return true;
  }
  await pool.query("DELETE FROM resume_objects WHERE id=$1 AND phase='deleting' AND due_at=$2", lease);
  return true;
}

module.exports = { withResumeObject, readObject, cleanupNext, StorageUnavailable, STORAGE_BUDGET };
