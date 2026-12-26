const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { integration, app, pool, request, signup, signupProof } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');
const { applicationForm, pdf } = require('./pdf-fixtures');
const { fixture, get, call } = require('./report-fixtures');
const { cleanupNext } = require('../src/services/resumeObjects');
const { maintenance } = require('../src/services/maintenance');

const listing = {
  title: 'Rail systems intern', company: 'Fixture Studio', type: 'internship', location: 'Pune',
  description: 'Compare test schedules', requirements: 'TypeScript', skills_required: ['TypeScript'],
};
const create = (user, key, body = listing) => request('/api/jobs', {
  method: 'POST', token: user.token, headers: { 'Idempotency-Key': key }, body,
});
const receipts = async id => (await pool.query('SELECT * FROM write_receipts WHERE result_id=$1', [id])).rows;
const replayed = result => result.headers.get('Idempotency-Replayed');

async function register(role) {
  const account = { email: randomUUID() + '@example.test', role, fullName: 'Test Person', password: randomUUID() };
  const body = { ...account, ...await signupProof(account) };
  const result = await request('/api/auth/signup', { method: 'POST', body });
  assert.equal(result.status, 200);
  assert.equal(result.body.profile.email_verified, true);
  // OTP completion remains one-time. Never replay credentials from a write receipt.
  const repeated = await request('/api/auth/signup', { method: 'POST', body });
  assert.equal(repeated.status, 400);
  assert.equal(repeated.body.token, undefined);
  assert.deepEqual(await receipts(result.body.profile.id), []);
  return result.body;
}

integration('verified recruiter retries converge on one committed job, even after a lost response', async () => {
  const owner = await register('recruiter');
  const key = randomUUID();
  assert.equal((await create(owner, key)).status, 403);
  await seedCompany(owner, await signup(), listing.company);
  assert.equal((await create(owner, 'invalid-key')).status, 400);
  const results = await Promise.all([create(owner, key), create(owner, key.toUpperCase()), create(owner, key)]);
  assert.deepEqual(results.map(result => result.status), [200, 200, 200]);
  assert.equal(results.filter(result => replayed(result) === 'true').length, 2);
  const job = results[0].body.job;
  for (const result of results) assert.deepEqual(result.body.job, job);
  assert.equal(job.review_status, 'pending');
  assert.equal((await get(owner, '/jobs/mine')).jobs.length, 1);
  const afterCommit = await create(owner, key, { ...listing, title: ' ' + listing.title });
  assert.equal(replayed(afterCommit), 'true');
  assert.deepEqual(afterCommit.body.job, job);
  const changed = await create(owner, key, { ...listing, salary_min: 5000 });
  assert.equal(changed.status, 409);
  assert.equal(changed.body.job, undefined);
  const records = await receipts(job.id);
  assert.equal(records.length, 1);
  const [row] = records;
  assert.deepEqual(Object.keys(row).sort(), ['created_at', 'fingerprint', 'request_key', 'result_id']);
  assert.equal(row.request_key.length, 32);
  assert.equal(row.fingerprint.length, 32);
  assert.equal(JSON.stringify(row).includes(key), false);
});

integration('the same UUID is independent for different recruiters and rejects competing payloads', async () => {
  const reviewer = await signup();
  const first = await signup('recruiter');
  const other = await signup('recruiter');
  for (const owner of [first, other]) await seedCompany(owner, reviewer, listing.company);
  const key = randomUUID();
  const attempts = await Promise.all([create(first, key), create(first, key, { ...listing, title: 'Other title' })]);
  assert.deepEqual(attempts.map(result => result.status).sort(), [200, 409]);
  const accepted = attempts.find(result => result.status === 200).body.job;
  const response = await create(other, key);
  assert.equal(response.status, 200);
  assert.equal(replayed(response), null);
  assert.notEqual(response.body.job.id, accepted.id);
  assert.equal(response.body.job.recruiter_id, other.profile.id);
  assert.equal((await get(first, '/jobs/mine')).jobs.length, 1);
  assert.equal((await get(other, '/jobs/mine')).jobs.length, 1);
});

integration('a PDF retry preserves one live resume and one notice, then honors withdrawal', async t => {
  const { owner, ids: [id] } = await fixture();
  const { job } = await get(null, '/jobs/' + id);
  const candidate = await register('seeker');
  const key = randomUUID();
  const fields = { job_id: id, revision: job.revision, cover_letter: 'Fictional cover letter' };
  const apply = (changes = {}, file, value = key) => request('/api/applications', {
    token: candidate.token, method: 'POST', headers: { 'Idempotency-Key': value },
    body: applicationForm({ ...fields, ...changes }, { file }),
  });
  const notices = async applicationId => (await pool.query(
    'SELECT event_id,kind FROM application_notices WHERE application_id=$1 ORDER BY kind', [applicationId]
  )).rows;
  // Interleave a second HTTP request before the first insert commits,
  // while this process holds its single PDF slot. A busy reply must leave
  // the key usable for a later retry without creating another upload.
  const bucket = app().locals.resumeBucket;
  const upload = bucket.put.bind(bucket);
  let busy;
  const put = t.mock.method(bucket, 'put');
  put.mock.mockImplementationOnce(async (...args) => {
    busy = await apply();
    return upload(...args);
  });
  assert.equal((await apply({}, undefined, 'invalid')).status, 400);
  const result = await apply();
  assert.equal(result.status, 200);
  assert.equal(busy.status, 429);
  assert.equal(replayed(busy), null);
  const application = result.body.application;
  const queued = await notices(application.id);
  assert.deepEqual(queued.map(row => row.kind), ['submitted']);
  const replay = await apply();
  assert.deepEqual(replay.body, result.body);
  assert.equal(replayed(replay), 'true');
  assert.deepEqual(await notices(application.id), queued);
  for (const rejected of [
    await apply({ cover_letter: 'Different private letter' }),
    await apply({}, pdf(['Different fictional PDF'])),
    await apply({ revision: job.revision + 1 }),
  ]) {
    assert.equal(rejected.status, 409);
    assert.equal(rejected.body.application, undefined);
  }
  const path = '/applications/' + application.id;
  await call(owner, 'PATCH', path, { status: 'reviewing', expectedStatus: 'applied' });
  assert.equal((await apply()).body.application.status, 'reviewing');
  assert.equal((await receipts(application.id)).length, 1);
  assert.equal((await get(candidate, '/applications/mine')).applications.length, 1);
  assert.deepEqual(await get(owner, path + '/resume'), await get(candidate, path + '/resume'));
  await call(candidate, 'DELETE', '/submissions/' + application.id);
  const withdrawn = await apply();
  assert.equal(withdrawn.status, 409);
  assert.equal(withdrawn.body.application, undefined);
  assert.equal(replayed(withdrawn), null);
  assert.equal((await receipts(application.id)).length, 1);
  assert.deepEqual(await notices(application.id), []);
  assert.deepEqual((await get(candidate, '/applications/mine')).applications, []);
  await get(owner, path + '/resume', 404);
  assert.equal(put.mock.callCount(), 1);
  assert.equal(await cleanupNext(app()), true);
  assert.equal((await pool.query('SELECT FROM resume_objects')).rowCount, 0);
});

integration('receipt cleanup expires old keys while protecting recent writes', async () => {
  const owner = await signup('recruiter');
  await seedCompany(owner, await signup(), listing.company);
  const first = await create(owner, randomUUID());
  const second = await create(owner, randomUUID());
  await pool.query("UPDATE write_receipts SET created_at=now()-interval '25 hours' WHERE result_id=$1", [first.body.job.id]);
  await maintenance(app(), pool, { NODE_ENV: 'production', STAGING_TEST_USERS: 'test' }, {
    inspect: async () => ({ alerts: [] }),
  })();
  assert.equal((await receipts(first.body.job.id)).length, 0);
  assert.equal((await receipts(second.body.job.id)).length, 1);
  assert.equal((await get(owner, '/jobs/mine')).jobs.length, 2);
});
