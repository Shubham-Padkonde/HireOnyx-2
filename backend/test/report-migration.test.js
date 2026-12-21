const assert = require('node:assert/strict');
const { integration, signup, pool, schemaSql } = require('./helpers');
const { fixture, call, get, submit, queue, reason, revoke } = require('./report-fixtures');

integration('Upgrading preserves legacy decisions and prevents action against changed listing content', async () => {
  const { reviewer, ids: [id, other] } = await fixture(2);
  const seeker = await signup();
  await submit(seeker, id);
  await submit(seeker, other);
  const reports = await queue(reviewer);
  const original = reports.find(report => report.job.id === id);
  const dismissed = reports.find(report => report.job.id === other);
  await call(reviewer, 'PATCH', '/review/reports/' + dismissed.id, { status: 'dismissed', reason, revision: 1 });

  // Recreate the previous report layout and a pending report about old content.
  await pool.query('ALTER TABLE job_reports DROP COLUMN job_revision, ADD UNIQUE (job_id, seeker_id)');
  await pool.query("UPDATE jobs SET title='New responsibilities' WHERE id=$1", [id]);
  await pool.query(
    "UPDATE jobs SET review_status='approved', reviewed_by=$1, reviewed_at=now(), revision=revision+1 WHERE id=$2",
    [reviewer.profile.id, id]
  );
  await pool.query(schemaSql);
  await pool.query(schemaSql);
  const { job } = await get(null, '/jobs/' + id);
  const migrated = await queue(reviewer);
  const earlier = migrated.find(report => report.id === original.id);
  assert.equal(earlier.can_revoke, false);
  assert.equal(earlier.job.title, original.job.title);
  assert.equal(migrated.find(report => report.id === dismissed.id).status, 'dismissed');
  const resolve = '/review/reports/' + original.id;
  await call(reviewer, 'PATCH', resolve, { ...revoke, revision: job.revision }, 409);

  // Owner fixtures after a column migration use SQL until runtime grants are reapplied.
  const report = (listing, revision) => pool.query(
    "INSERT INTO job_reports (job_id, job_revision, seeker_id, category) VALUES ($1,$2,$3,'other')",
    [listing, revision, seeker.profile.id]
  );
  await assert.rejects(report(id, null), { code: 'HX008' });
  await assert.rejects(report(id, original.job.revision), { code: 'HX008' });
  await assert.rejects(report(other, dismissed.job.revision), { code: '23505' });
  await report(id, job.revision);
  await call(reviewer, 'PATCH', resolve, { status: 'dismissed', revision: job.revision, reason });
  const current = (await queue(reviewer)).find(row => row.job.id === id && row.status === 'pending');
  assert.equal(current.can_revoke, true);
  assert.equal(current.job.title, job.title);
  await get(null, '/jobs/' + id);
});
