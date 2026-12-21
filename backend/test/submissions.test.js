const assert = require('node:assert/strict');
const { applicationForm, resume, pdf } = require('./pdf-fixtures');
const { randomUUID } = require('node:crypto');
const { integration, pool, request, signup, app } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');
const { cleanupNext } = require('../src/services/resumeObjects');

const stored = async id => (await pool.query(
  'SELECT resume_text, resume_pdf, resume_object_id FROM applications WHERE id=$1', [id]
)).rows[0];
const object = async id => (await pool.query(
  'SELECT byte_count, due_at, due_at > now() AS deferred, attempts FROM resume_objects WHERE id=$1', [id]
)).rows[0];
const advance = id => pool.query("UPDATE resume_objects SET due_at = now() - interval '1 second' WHERE id=$1", [id]);

// Reuse one independent reviewer to keep the fixture below the real IP
// signup quota. Each test still gets a separate applicant, owner and job.
let sharedReviewer;
async function openRole() {
  const owner = await signup('recruiter');
  const reviewer = sharedReviewer ??= await signup('recruiter');
  const seeker = await signup();
  const company = 'Fictional Design Lab';
  await seedCompany(owner, reviewer, company);
  const { rows: [job] } = await pool.query(
    `INSERT INTO jobs (title, company, location, type, description, requirements, recruiter_id)
     VALUES ('Designer', $1, 'Pune', 'internship', 'Design', 'Figma', $2) RETURNING id`,
    [company, owner.profile.id]
  );
  await pool.query(
    "UPDATE jobs SET review_status='approved', reviewed_by=$1, reviewed_at=now() WHERE id=$2",
    [reviewer.profile.id, job.id]
  );

  return { owner, reviewer, seeker, job };
}

integration('seekers alone can inspect and permanently withdraw their own applications', async t => {
  const bucket = app().locals.resumeBucket;
  const get = t.mock.method(bucket, 'get');
  const { owner, reviewer, seeker, job } = await openRole();
  const other = await signup();
  const fields = { revision: 1, job_id: job.id, cover_letter: 'Cover letter' };
  async function call(user, path, method = 'GET', status = 200, body) {
    const response = await request('/api' + path, { method, token: user?.token, body });
    assert.equal(response.status, status, method + ' ' + path + ' returned ' + response.status + ' ' + (response.body.error || ''));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (status === 200 && path.endsWith('/resume')) {
      assert.equal(response.headers.get('content-type'), 'application/pdf');
      assert.equal(response.headers.get('content-disposition'), 'attachment; filename="resume.pdf"');
      assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
      assert.match(response.headers.get('content-security-policy'), /sandbox/);
      assert.equal(response.body.subarray(0, 5).toString(), '%PDF-');
      assert(response.body.toString('latin1').trimEnd().endsWith('%%EOF'));
    }
    return response.body;
  }
  const apply = (status, data = fields) => call(seeker, '/applications', 'POST', status, applicationForm(data));
  const { application } = await apply(200);
  const row = await stored(application.id);
  assert.equal(row.resume_text, null);
  assert.equal(row.resume_pdf, null);
  assert.match(row.resume_object_id, /^[0-9a-f-]{36}$/);
  assert(!('resume_object_id' in application || 'resume_pdf' in application));
  get.mock.resetCalls();
  await apply(409);
  const path = '/submissions/' + application.id;
  const recruiterPath = '/applications/' + application.id;
  const download = recruiterPath + '/resume';
  const listingPath = '/jobs/' + job.id;
  const counts = async () => {
    const { jobs } = await call(owner, '/jobs/mine');
    return jobs.find(item => item.id === job.id).application_count;
  };

  for (const method of ['GET', 'DELETE']) {
    await call(null, path, method, 401);
    await call(owner, path, method, 403);
    await call(seeker, '/submissions/not-an-id', method, 400);
    const invisible = await call(other, path, method, 404);
    assert.deepEqual(invisible, await call(other, '/submissions/' + randomUUID(), method, 404));
  }
  await call(null, download, 'GET', 401);
  await call(seeker, '/applications/not-an-id/resume', 'GET', 400);
  for (const user of [other, reviewer]) {
    assert.deepEqual(await call(user, download, 'GET', 404),
      await call(user, '/applications/' + randomUUID() + '/resume', 'GET', 404));
  }
  assert.equal(get.mock.callCount(), 0, 'failed authorization must not touch the bucket');
  const saved = await call(seeker, download);
  assert.deepEqual(await call(owner, download), saved);
  assert.equal(get.mock.callCount(), 2);
  assert(!saved.equals(resume));
  assert(!saved.includes('Private fictional applicant'));
  const ciphertext = await bucket.get(row.resume_object_id);
  assert(Buffer.isBuffer(ciphertext) && ciphertext.length > 0);
  assert(!ciphertext.includes('%PDF-'));
  assert(!ciphertext.includes('Private fictional applicant'));
  const active = await object(row.resume_object_id);
  assert.equal(Number(active.byte_count), ciphertext.length);
  assert.equal(active.due_at, null);
  assert.equal(await cleanupNext(app()), false);
  assert.equal(await counts(), 1);
  await call(owner, recruiterPath, 'PATCH', 200, { status: 'reviewing' });
  await call(owner, listingPath, 'PATCH', 200, { is_active: false });
  const { submission } = await call(seeker, path);
  assert.deepEqual(submission, {
    ...application, job_id: fields.job_id, cover_letter: fields.cover_letter, status: 'reviewing', resume_text: null, has_resume_pdf: true,
    full_name: seeker.profile.full_name, email: seeker.profile.email,
  });
  const detail = (await call(owner, recruiterPath)).application;
  assert.equal(detail.resume_text, null);
  assert.equal(detail.has_resume_pdf, true);
  assert(!('resume_pdf' in detail || 'resume_object_id' in detail));
  const summaries = await Promise.all([
    call(seeker, '/applications/mine'), call(seeker, '/applications/check/' + job.id),
    call(owner, '/applications/recruiter'), call(owner, listingPath + '/applicants'),
    call(owner, '/applications/recruiter?summary=true'),
  ]);
  assert.doesNotMatch(JSON.stringify(summaries), /resume_object_id|resume_pdf/);
  assert(!JSON.stringify([summaries, detail, submission, application]).includes(row.resume_object_id));

  // Two concurrent withdrawals affect one row. Neither response repeats private data.
  const withdrawals = await Promise.all([1, 2].map(() =>
    request('/api' + path, { method: 'DELETE', token: seeker.token })
  ));
  assert.deepEqual(withdrawals.map(r => r.status).sort(), [200, 404]);
  assert.deepEqual(withdrawals.find(r => r.status === 200).body, { success: true });
  assert.equal((await pool.query('SELECT FROM applications WHERE id=$1', [application.id])).rowCount, 0);
  assert.equal((await object(row.resume_object_id)).deferred, false);

  get.mock.resetCalls();
  await call(seeker, path, 'GET', 404);
  await call(seeker, download, 'GET', 404);
  await call(owner, download, 'GET', 404);
  assert.equal(get.mock.callCount(), 0, 'withdrawal revokes access before object cleanup');
  assert.equal(await cleanupNext(app()), true);
  assert.equal(await object(row.resume_object_id), undefined);
  await assert.rejects(bucket.get(row.resume_object_id));
  await call(owner, recruiterPath, 'GET', 404);
  await call(owner, recruiterPath, 'PATCH', 404, { status: 'selected' });
  assert.deepEqual((await call(seeker, '/applications/mine')).applications, []);
  assert.equal((await call(seeker, '/applications/check/' + job.id)).application, null);
  assert.deepEqual((await call(owner, '/applications/recruiter')).applications, []);
  assert.deepEqual((await call(owner, '/applications/recruiter?summary=true')).applications, []);
  assert.deepEqual((await call(owner, listingPath + '/applicants')).applicants, []);
  assert.equal(await counts(), 0);

  // Reapplication follows normal visibility and duplicate rules. A late retry
  // using the old ID cannot delete the replacement or another seeker's row.
  await apply(409);
  await call(owner, listingPath, 'PATCH', 200, { is_active: true });
  fields.revision = (await call(null, listingPath)).job.revision;
  const replacement = (await apply(200, { job_id: job.id, revision: fields.revision })).application;
  const second = (await call(other, '/applications', 'POST', 200, applicationForm(fields))).application;
  assert.notEqual(replacement.id, application.id);
  await call(seeker, path, 'DELETE', 404);
  await apply(409);
  assert.equal(await counts(), 2);
  const replacementPath = '/submissions/' + replacement.id;
  assert.equal((await call(seeker, replacementPath)).submission.cover_letter, null);
  await call(seeker, replacementPath, 'DELETE');
  assert.equal(await cleanupNext(app()), true);
  assert.equal(await counts(), 1);
  assert.equal((await call(other, '/submissions/' + second.id)).submission.has_resume_pdf, true);
  const secondDownload = '/applications/' + second.id + '/resume';
  await call(seeker, secondDownload, 'GET', 404);
  await call(other, secondDownload);

  // Identical PDFs cannot be interchanged between different applications.
  const secondRow = await stored(second.id);
  assert.notEqual(row.resume_object_id, secondRow.resume_object_id);
  assert(!ciphertext.equals(await bucket.get(secondRow.resume_object_id)));
  get.mock.mockImplementationOnce(async () => Buffer.from(ciphertext));
  const failure = await call(other, secondDownload, 'GET', 500);
  assert.equal(failure.success, false);
  assert.doesNotMatch(JSON.stringify(failure), /Private|crypto|decrypt|cipher|stack|%PDF/i);
  await call(seeker, secondDownload, 'GET', 404);

  // Deleting a parent record must also queue file deletion, even if there
  // was no HTTP withdrawal to notify the worker.
  await pool.query('DELETE FROM jobs WHERE id=$1', [job.id]);
  assert.equal(await stored(second.id), undefined);
  assert.equal((await object(secondRow.resume_object_id)).deferred, false);
  assert.equal(await cleanupNext(app()), true);
  await assert.rejects(bucket.get(secondRow.resume_object_id));
});

integration('applications require a single genuine PDF and never store rejected fields or queue receipts', async () => {
  const { owner, seeker, job } = await openRole();
  const fields = { revision: 1, job_id: job.id };
  const notices = async () => (await pool.query('SELECT event_id FROM application_notices ORDER BY event_id')).rows;
  const before = await notices();
  const send = (user, body) => request('/api/applications', { method: 'POST', token: user?.token, body });
  assert.equal((await send(null, applicationForm(fields))).status, 401);
  assert.equal((await send(owner, applicationForm(fields))).status, 403);

  const twoFiles = applicationForm(fields);
  twoFiles.append('resume', twoFiles.get('resume'));
  const twoJobs = applicationForm(fields);
  twoJobs.append('job_id', job.id);
  for (const [label, body, expected] of [
    ['JSON text', { ...fields, resume_text: 'Private text' }, 400],
    ['form text', applicationForm({ ...fields, resume_text: 'Private text' }, { file: null }), 400],
    ['mixed text and PDF', applicationForm({ ...fields, resume_text: 'Private text' }), 400],
    ['missing PDF', applicationForm(fields, { file: null }), 400],
    ['wrong MIME', applicationForm(fields, { type: 'text/plain' }), 400],
    ['wrong extension', applicationForm(fields, { name: 'private.pdf.txt' }), 400],
    ['two PDFs', twoFiles, 400],
    ['two jobs', twoJobs, 400],
    ['non-PDF', applicationForm(fields, { file: 'Private text' }), 422],
    ['malformed PDF', applicationForm(fields, { file: '%PDF-1.4\nPrivate text\n%%EOF' }), 422],
    ['too many pages', applicationForm(fields, { file: pdf(['Private'], 6) }), 422],
    ['oversize', applicationForm(fields, { file: Buffer.alloc(5 * 1024 * 1024 + 1) }), 413],
  ]) {
    const result = await send(seeker, body);
    assert.equal(result.status, expected, label);
    assert.equal(result.body.success, false);
    assert.doesNotMatch(JSON.stringify(result.body), /private|paste|stack|%PDF/i);
  }
  await assert.rejects(pool.query(
    'INSERT INTO applications(job_id,seeker_id,resume_text) VALUES ($1,$2,$3)',
    [job.id, seeker.profile.id, 'Legacy text']
  ), { code: 'HX002' });
  await assert.rejects(pool.query(
    'INSERT INTO applications(job_id,seeker_id,resume_pdf) VALUES ($1,$2,$3)',
    [job.id, seeker.profile.id, resume]
  ), { code: 'HX002' });
  assert.equal((await pool.query('SELECT FROM applications WHERE job_id=$1', [job.id])).rowCount, 0);
  assert.deepEqual(await notices(), before);
});

integration('uncertain upload or a job paused during upload leaves no application and no orphaned file', async t => {
  const { seeker, job } = await openRole();
  const bucket = app().locals.resumeBucket;
  const original = bucket.put.bind(bucket);
  const put = t.mock.method(bucket, 'put');
  const upload = () => request('/api/applications', {
    token: seeker.token, method: 'POST', body: applicationForm({ revision: 1, job_id: job.id }),
  });
  const receipts = async () => (await pool.query('SELECT event_id FROM application_notices ORDER BY event_id')).rows;
  const before = await receipts();
  const verifyRollback = async id => {
    assert(id);
    assert.equal((await pool.query('SELECT FROM applications WHERE job_id=$1', [job.id])).rowCount, 0);
    assert.deepEqual(await receipts(), before);
    // A timed-out storage request may have succeeded remotely. Even if the
    // upload process exits, a future cleanup must be able to remove it.
    if (await object(id)) {
      assert((await object(id)).due_at);
      await advance(id);
      assert.equal(await cleanupNext(app()), true);
    }
    assert.equal(await object(id), undefined);
    await assert.rejects(bucket.get(id));
  };
  let uploaded;
  put.mock.mockImplementationOnce(async (id, bytes) => {
    uploaded = id;
    await original(id, bytes);
    throw new Error('Timeout for private object ' + id);
  });
  const failed = await upload();
  assert.equal(failed.status, 503);
  assert(!JSON.stringify(failed.body).includes(uploaded));
  assert.doesNotMatch(JSON.stringify(failed.body), /timeout for private|%PDF|stack|cipher/i);
  await verifyRollback(uploaded);

  let paused;
  put.mock.mockImplementationOnce(async (id, bytes) => {
    paused = id;
    await original(id, bytes);
    await pool.query('UPDATE jobs SET is_active=false WHERE id=$1', [job.id]);
  });
  assert.equal((await upload()).status, 409);
  assert.notEqual(uploaded, paused);
  await verifyRollback(paused);
});

integration('a storage outage does not expose private details or delay withdrawal, and deletion retries', async t => {
  const { seeker, owner, job } = await openRole();
  const bucket = app().locals.resumeBucket;
  const result = await request('/api/applications', {
    method: 'POST', token: seeker.token, body: applicationForm({ revision: 1, job_id: job.id }),
  });
  assert.equal(result.status, 200);
  const { id } = result.body.application;
  const { resume_object_id } = await stored(id);
  const download = user => request('/api/applications/' + id + '/resume', { token: user.token });
  const unavailable = async () => { throw new Error('Private storage failure ' + resume_object_id); };
  const originalRead = bucket.get;
  const get = t.mock.method(bucket, 'get');
  get.mock.mockImplementationOnce(unavailable);
  const failed = await download(owner);
  assert.equal(failed.status, 503);
  assert.equal(failed.headers.get('cache-control'), 'no-store');
  assert.equal(failed.headers.get('content-disposition'), null);
  assert(!JSON.stringify(failed.body).includes(resume_object_id));
  assert.doesNotMatch(JSON.stringify(failed.body), /private storage failure|%PDF|stack|cipher/i);
  assert.equal((await download(owner)).status, 200);

  get.mock.mockImplementationOnce(async key => {
    const bytes = await originalRead(key);
    await pool.query('UPDATE users SET session_version=session_version+1 WHERE id=$1', [owner.profile.id]);
    return bytes;
  });
  const revoked = await download(owner);
  assert.equal(revoked.status, 404);
  assert.equal(revoked.headers.get('content-disposition'), null);
  assert.equal((await download(seeker)).status, 200);
  const remove = t.mock.method(bucket, 'remove');
  remove.mock.mockImplementationOnce(unavailable);
  const withdrawn = await request('/api/submissions/' + id, { token: seeker.token, method: 'DELETE' });
  assert.equal(withdrawn.status, 200);
  assert.equal(await stored(id), undefined);
  assert.equal((await object(resume_object_id)).deferred, false);
  assert.equal(await cleanupNext(app()), true);
  const queued = await object(resume_object_id);
  assert.equal(queued.deferred, true);
  assert.equal(queued.attempts, 1);
  assert.equal(await cleanupNext(app()), false, 'do not spin during a bucket outage');
  assert(Buffer.isBuffer(await bucket.get(resume_object_id)));
  get.mock.resetCalls();
  assert.equal((await download(owner)).status, 401);
  assert.equal((await download(seeker)).status, 404);
  assert.equal(get.mock.callCount(), 0);

  await advance(resume_object_id);
  assert.equal(await cleanupNext(app()), true);
  assert.equal(remove.mock.callCount(), 2);
  assert.equal(await object(resume_object_id), undefined);
  await assert.rejects(bucket.get(resume_object_id));
});

integration('a delayed deletion result cannot replace a newer lease after repeated retries', async t => {
  const bucket = app().locals.resumeBucket;
  let failed;
  let claimed;
  t.mock.method(bucket, 'remove', async id => {
    // A later worker acquired a new deadline while this one was away. Once
    // attempts reaches ten, its value alone no longer identifies the claim.
    await pool.query("UPDATE resume_objects SET due_at=now()+interval '3 minutes' WHERE id=$1", [id]);
    claimed = await object(id);
    if (failed) throw new Error('Temporary outage');
  });
  for (failed of [true, false]) {
    const id = randomUUID();
    await pool.query(
      `INSERT INTO resume_objects (id, application_id, byte_count, phase, due_at, attempts)
       VALUES ($1, $2, 100, 'deleting', now(), 10)`, [id, randomUUID()]
    );
    assert.equal(await cleanupNext(app()), true);
    assert.equal(claimed.attempts, 10);
    assert.deepEqual(await object(id), claimed);
    await pool.query('DELETE FROM resume_objects WHERE id=$1', [id]);
  }
});
