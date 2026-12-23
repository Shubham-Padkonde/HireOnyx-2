const assert = require('node:assert/strict');
const { app, integration, pool, request, signup } = require('./helpers');
const { applicationForm } = require('./pdf-fixtures');
const { fixture, call, get } = require('./report-fixtures');
const { cleanupNext } = require('../src/services/resumeObjects');

const apply = (seeker, job, expected = 200) => call(seeker, 'POST', '/applications',
  applicationForm({ job_id: job.id, revision: job.revision, cover_letter: 'Fictional cover letter' }), expected);

integration('pausing one approved role hides it from discovery but preserves submissions and other roles', async () => {
  const { owner, ids: [id, sibling] } = await fixture(2);
  const seeker = await signup();
  const visitor = await signup();
  const path = '/jobs/' + id;
  const { job } = await get(null, path);
  const { application } = await apply(seeker, job);
  await call(visitor, 'POST', path + '/saved');
  const locations = async () => (await get(null, '/jobs/locations')).counts.Remote;
  const saved = async () => (await get(visitor, '/jobs/shortlist?view=saved')).jobs.map(j => j.id);
  const before = await locations();
  assert.deepEqual(await saved(), [id]);

  await call(owner, 'PATCH', path, { is_active: false });
  await get(null, path, 404);
  const results = (await get(null, '/jobs?location=Remote')).jobs.map(j => j.id);
  assert(!results.includes(id));
  assert(results.includes(sibling));
  assert.equal(await locations(), before - 1);
  assert.deepEqual(await saved(), []);
  await apply(visitor, job, 409);

  const mine = (await get(seeker, '/applications/mine')).applications;
  assert.deepEqual(mine.map(a => [a.id, a.jobs.available]), [[application.id, false]]);
  const paused = (await get(owner, '/jobs/mine')).jobs.find(j => j.id === id);
  assert.equal(paused.review_status, 'approved');
  assert.equal(paused.is_active, false);
  assert.equal(paused.application_count, 1);
  assert.deepEqual((await get(owner, path + '/applicants')).applicants.map(a => a.id), [application.id]);

  await call(owner, 'PATCH', path, { is_active: true });
  assert.equal(await locations(), before);
  assert.deepEqual(await saved(), [id]);
  assert.equal((await apply(visitor, job, 409)).code, 'LISTING_CHANGED');
  assert.equal((await get(visitor, '/applications/check/' + id)).application, null);
});

integration('withdrawing a decided submission during a recruiter download leaves the other applicant intact', async t => {
  const { owner, ids: [id] } = await fixture();
  const { job } = await get(null, '/jobs/' + id);
  const seeker = await signup();
  const other = await signup();
  const { application } = await apply(seeker, job);
  const { application: remaining } = await apply(other, job);
  const path = '/applications/' + application.id;
  let expectedStatus = 'applied';
  for (const status of ['reviewing', 'selected', 'rejected']) {
    await call(owner, 'PATCH', path, { status, expectedStatus });
    assert.equal((await get(seeker, '/submissions/' + application.id)).submission.status, status);
    expectedStatus = status;
  }
  await call(owner, 'PATCH', '/jobs/' + id, { is_active: false });
  const notices = async key => (await pool.query(
    'SELECT event_id FROM application_notices WHERE application_id=$1 ORDER BY kind', [key]
  )).rows;
  const retained = await notices(remaining.id);
  assert.equal(retained.length, 1);
  assert.equal((await notices(application.id)).length, 2);

  // Interleave a real withdrawal after storage read and before the HTTP response.
  // Use the in-memory bucket as a barrier instead of relying on a timing delay.
  const bucket = app().locals.resumeBucket;
  const read = bucket.get.bind(bucket);
  let removedKey, withdrawal;
  t.mock.method(bucket, 'get').mock.mockImplementationOnce(async key => {
    const bytes = await read(key);
    removedKey = key;
    withdrawal = await request('/api/submissions/' + application.id, { token: seeker.token, method: 'DELETE' });
    return bytes;
  });
  const pending = await request('/api' + path + '/resume', { token: owner.token });
  assert.equal(withdrawal.status, 200);
  assert.equal(pending.status, 404);
  assert.equal(pending.headers.get('content-disposition'), null);
  assert.equal(pending.body.success, false);
  await call(owner, 'PATCH', path, { status: 'selected', expectedStatus: 'rejected' }, 404);
  assert.deepEqual(await notices(application.id), []);
  assert.deepEqual(await notices(remaining.id), retained);
  assert.deepEqual((await get(owner, '/jobs/' + id + '/applicants')).applicants.map(a => a.id), [remaining.id]);
  assert.equal((await get(owner, '/jobs/mine')).jobs[0].application_count, 1);

  assert.equal(await cleanupNext(app()), true);
  await assert.rejects(read(removedKey));
  const download = '/applications/' + remaining.id + '/resume';
  const survivor = await get(other, download);
  assert.equal(survivor.subarray(0, 5).toString(), '%PDF-');
  assert.deepEqual(await get(owner, download), survivor);
});
