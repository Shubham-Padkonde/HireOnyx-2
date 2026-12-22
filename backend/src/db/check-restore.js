// Operator-only verification on a small, isolated restore with writers stopped.
// No HTTP route, mail transport, background workers or object writes.
const { decryptResume, loadResumeKey } = require('../services/resumeStorage');
const { createResumeBucket } = require('../services/resumeBucket');

function recoveredKey(env) {
  // Match the single-service deployment's key handling without changing the
  // process environment or silently preferring one key over another.
  const settings = {
    RESUME_KEY_BASE64: env.RESUME_KEY_BASE64,
    RESUME_ENCRYPTION_KEY: env.RESUME_ENCRYPTION_KEY,
    JWT_SECRET: env.JWT_SECRET,
  };
  require('../../serve-public').configureResumeKey(settings);
  return loadResumeKey(settings);
}

async function verifyRestoredFiles(db, bucket, key, expected) {
  if (!Number.isSafeInteger(expected) || expected < 1 || expected > 20) {
    throw new Error('Provide the expected count of 1 to 20 live demo PDFs.');
  }
  // A single consistent SELECT. No account addresses, letters or PDF bodies.
  const { rows } = await db.query(`
    SELECT a.id, a.job_id, a.seeker_id, a.resume_object_id, o.byte_count
      FROM applications a
      FULL OUTER JOIN (SELECT id, application_id, byte_count FROM resume_objects WHERE phase='live') o
        ON a.resume_object_id=o.id AND o.application_id=a.id
     LIMIT 21`);
  if (rows.length !== expected || rows.some(row => !row.id || !row.resume_object_id || !row.byte_count) ||
      rows.reduce((sum, row) => sum + row.byte_count, 0) > 32 * 1024 * 1024) {
    throw new Error('Check the recovery inventory, limits and live object references.');
  }
  let verified = 0;
  for (const row of rows) {
    let plain;
    try {
      const bytes = await bucket.get(row.resume_object_id);
      if (bytes.length !== row.byte_count) continue;
      plain = decryptResume(key, { ...row, resume_pdf: bytes });
      if (plain.subarray(0, 5).equals(Buffer.from('%PDF-'))) verified++;
    } catch {
      // An unavailable or unauthenticated file counts as unverified.
    } finally {
      plain?.fill(0);
    }
  }
  return { expected, verified, failed: expected - verified };
}

if (require.main === module) {
  (async () => {
    // No implicit .env fallback to the active service configuration.
    const env = process.env;
    if (env.NODE_ENV !== 'recovery' || !env.DATABASE_URL || env.ADMIN_DATABASE_URL ||
        !/^(?:[1-9]|1\d|20)$/.test(env.EXPECTED_RESTORE_PDFS || '')) {
      throw new Error('Check restore inputs.');
    }
    const pool = require('./pool');
    try {
      const report = await verifyRestoredFiles(pool, createResumeBucket(), recoveredKey(env), Number(env.EXPECTED_RESTORE_PDFS));
      console.log(JSON.stringify(report));
      if (report.failed) process.exitCode = 1;
    } finally {
      await pool.end();
    }
  })().catch(() => {
    console.error('Restore verification incomplete. Check settings, permissions, inventory and limits.');
    process.exitCode = 2;
  });
}

module.exports = { verifyRestoredFiles, recoveredKey };
