const assert = require('node:assert/strict');
const { applicationForm, resume, pdf } = require('./pdf-fixtures');
const { randomUUID } = require('node:crypto');
const { integration, pool, request, signup } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');

async function openRole() {
  const owner = await signup('recruiter');
  const reviewer = await signup('recruiter');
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

integration('seekers alone can inspect and permanently withdraw their own applications', async () => {
  const { owner, reviewer, seeker, job } = await openRole();
  const other = await signup();
  const fields = { job_id: job.id, cover_letter: 'Cover letter' };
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
  const saved = await call(seeker, download);
  assert.deepEqual(await call(owner, download), saved);
  assert(!saved.equals(resume));
  assert(!saved.includes('Private fictional applicant'));
  const stored = async id => (await pool.query(
    'SELECT resume_text, resume_pdf FROM applications WHERE id=$1', [id]
  )).rows[0];
  const row = await stored(application.id);
  assert.equal(row.resume_text, null);
  assert(Buffer.isBuffer(row.resume_pdf) && row.resume_pdf.length > 0);
  assert(!row.resume_pdf.includes('%PDF-'));
  assert(!row.resume_pdf.includes('Private fictional applicant'));
  assert.equal(await counts(), 1);
  await call(owner, recruiterPath, 'PATCH', 200, { status: 'reviewing' });
  await call(owner, listingPath, 'PATCH', 200, { is_active: false });
  const { submission } = await call(seeker, path);
  assert.deepEqual(submission, {
    ...application, ...fields, status: 'reviewing', resume_text: null, has_resume_pdf: true,
    full_name: seeker.profile.full_name, email: seeker.profile.email,
  });
  const detail = (await call(owner, recruiterPath)).application;
  assert.equal(detail.resume_text, null);
  assert.equal(detail.has_resume_pdf, true);
  assert(!('resume_pdf' in detail));

  // Two concurrent withdrawals affect one row. Neither response repeats private data.
  const withdrawals = await Promise.all([1, 2].map(() =>
    request('/api' + path, { method: 'DELETE', token: seeker.token })
  ));
  assert.deepEqual(withdrawals.map(r => r.status).sort(), [200, 404]);
  assert.deepEqual(withdrawals.find(r => r.status === 200).body, { success: true });
  assert.equal((await pool.query('SELECT FROM applications WHERE id=$1', [application.id])).rowCount, 0);

  await call(seeker, path, 'GET', 404);
  await call(seeker, download, 'GET', 404);
  await call(owner, download, 'GET', 404);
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
  const replacement = (await apply(200, { job_id: job.id })).application;
  const second = (await call(other, '/applications', 'POST', 200, applicationForm(fields))).application;
  assert.notEqual(replacement.id, application.id);
  await call(seeker, path, 'DELETE', 404);
  await apply(409);
  assert.equal(await counts(), 2);
  const replacementPath = '/submissions/' + replacement.id;
  assert.equal((await call(seeker, replacementPath)).submission.cover_letter, null);
  await call(seeker, replacementPath, 'DELETE');
  assert.equal(await counts(), 1);
  assert.equal((await call(other, '/submissions/' + second.id)).submission.has_resume_pdf, true);
  const secondDownload = '/applications/' + second.id + '/resume';
  await call(seeker, secondDownload, 'GET', 404);
  await call(other, secondDownload);

  // Only the test database owner can simulate a storage mistake. Even two
  // identical PDFs cannot be interchanged between different applications.
  const secondRow = await stored(second.id);
  assert(!row.resume_pdf.equals(secondRow.resume_pdf));
  await pool.query('UPDATE applications SET resume_pdf=$1 WHERE id=$2', [row.resume_pdf, second.id]);
  const failure = await call(other, secondDownload, 'GET', 500);
  assert.equal(failure.success, false);
  assert.doesNotMatch(JSON.stringify(failure), /Private|crypto|decrypt|cipher|stack|%PDF/i);
  await call(seeker, secondDownload, 'GET', 404);
});

integration('applications require a single genuine PDF and never store rejected fields or queue receipts', async () => {
  const { owner, seeker, job } = await openRole();
  const fields = { job_id: job.id };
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
