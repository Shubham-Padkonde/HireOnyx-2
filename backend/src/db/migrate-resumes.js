// Owner-only, offline upgrade. Require an explicit connection and an explicit
// --apply. The API role cannot update either storage column.
if (require.main === module) {
  require('dotenv').config({ quiet: true });
  if (!process.env.ADMIN_DATABASE_URL || !['--dry-run', '--apply'].includes(process.argv[2] || '--dry-run') ||
      process.argv.length > 3) {
    console.error('Set ADMIN_DATABASE_URL and use npm run migrate:resumes [-- --apply].');
    process.exit(1);
  }
  process.env.DATABASE_URL = process.env.ADMIN_DATABASE_URL;
}
const pool = require('./pool');
const { withResumeObject, readObject } = require('../services/resumeObjects');
const { loadResumeKey, decryptResume } = require('../services/resumeStorage');

const legacy = 'resume_pdf IS NOT NULL AND resume_object_id IS NULL';
async function migrateResumes(app, { apply = false } = {}) {
  const { rows: [plan] } = await pool.query(
    `SELECT count(*)::integer AS files, coalesce(sum(octet_length(resume_pdf)),0)::text AS bytes
     FROM applications WHERE ${legacy}`
  );
  let migrated = 0;
  if (apply) {
    // Hold at most one document at a time. A repeated run skips committed rows.
    while (migrated < plan.files) {
      const { rows: [row] } = await pool.query(
        `SELECT id, job_id, seeker_id, resume_pdf, xmin::text AS revision
         FROM applications WHERE ${legacy} ORDER BY id LIMIT 1`
      );
      if (!row) break;
      const pdf = decryptResume(app.locals.resumeKey, row);
      const valid = pdf.subarray(0, 5).toString('latin1') === '%PDF-';
      pdf.fill(0);
      if (!valid) throw new Error('Unexpected legacy document format.');
      await withResumeObject(app, row.id, row.resume_pdf, async id => {
        const saved = await readObject(app, id);
        if (!saved.equals(row.resume_pdf)) throw new Error('Upload verification failed.');
        // A concurrent edit or withdrawal must never be overwritten.
        const result = await pool.query(
          `UPDATE applications SET resume_pdf=NULL, resume_object_id=$2
           WHERE id=$1 AND xmin::text=$3 AND ${legacy}`, [row.id, id, row.revision]
        );
        if (result.rowCount !== 1) throw new Error('Application changed during migration.');
      });
      migrated++;
    }
  }
  return { ...plan, migrated };
}

if (require.main === module) {
  const apply = process.argv[2] === '--apply';
  (async () => {
    const locals = apply ? {
      resumeKey: loadResumeKey(),
      resumeBucket: require('../services/resumeBucket').createResumeBucket(),
    } : {};
    const result = await migrateResumes({ locals }, { apply });
    console.log(apply ? 'Migration complete.' : 'Dry run. No changes.', result);
  })().catch(() => {
    console.error('Migration stopped. Check the schema, original key, bucket and capacity. Run a dry run before resuming.');
    process.exitCode = 1;
  }).finally(() => pool.end());
}

module.exports = { migrateResumes };
