const assert = require('node:assert/strict');
const { integration, signup, pool } = require('./helpers');
const { fixture, call, get, submit, queue, revoke } = require('./report-fixtures');

integration('A revised listing accepts a new report only after the seeker sees the revised version', async () => {
  const { owner, reviewer, ids: [id] } = await fixture();
  const seeker = await signup();
  const path = '/jobs/' + id;
  const { job: original } = await get(null, path);
  await submit(seeker, id, 200, original.revision);
  const oldReport = (await queue(reviewer)).find(report => report.job.id === id);
  const resolve = '/review/reports/' + oldReport.id;
  await call(reviewer, 'PATCH', resolve, { ...revoke, revision: original.revision });
  const { job: pending } = await call(owner, 'POST', path + '/resubmit', {
    title: 'Updated intern', company: original.company, location: 'Pune', type: original.type,
    description: 'Changed responsibilities', requirements: 'Revised requirements',
  });
  await call(reviewer, 'PATCH', '/review' + path, { review_status: 'approved', revision: pending.revision });
  const { job } = await get(null, path);
  assert.equal((await submit(seeker, id, 409, original.revision)).code, 'LISTING_CHANGED');
  await call(reviewer, 'PATCH', resolve, { ...revoke, revision: job.revision }, 409);
  await submit(seeker, id, 200, job.revision);
  const duplicate = await submit(seeker, id, 409, job.revision);
  assert.match(duplicate.error, /already reported/);
  const { rows } = await pool.query(
    "SELECT job_revision, job_snapshot->>'title' AS title, status FROM job_reports WHERE job_id=$1 ORDER BY job_revision", [id]
  );
  assert.deepEqual(rows, [
    { job_revision: original.revision, title: original.title, status: 'revoked' },
    { job_revision: job.revision, title: job.title, status: 'pending' },
  ]);
});
