const assert = require('node:assert/strict');
const { applicationForm } = require('./pdf-fixtures');
const { integration, pool, app, signup, request } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');

integration('the mailbox gate covers public API writes, processing and database inserts even after an email change', async t => {
  const owner = await signup('recruiter');
  const admin = await signup('seeker');
  const seeker = await signup('seeker', { verified: false });
  assert.equal(seeker.profile.email_verified, false);
  const token = seeker.token;
  const post = (route, body) => request('/api/' + route, { token, method: 'POST', body });
  const company = 'Demo Company';
  await seedCompany(owner, admin, company);
  const { rows: [job] } = await pool.query(
    `INSERT INTO jobs (title, company, location, type, description, requirements, recruiter_id)
       VALUES ('Engineer', $1, 'Pune', 'internship', 'Engineering', 'React', $2) RETURNING id`,
    [company, owner.profile.id]
  );
  await pool.query("UPDATE jobs SET review_status='approved', reviewed_by=$1, reviewed_at=now() WHERE id=$2",
    [admin.profile.id, job.id]);
  const apply = () => post('applications', applicationForm({ revision: 1, job_id: job.id }));
  const report = () => post('reports', { job_id: job.id, revision: 1, category: 'other' });
  async function denied() {
    for (const attempt of [apply(), post('applications', { job_id: job.id, resume_text: 'Sample candidate' }),
      report(), post('ai/parse-resume'), post('ai/match-single')]) {
      const result = await attempt;
      assert.equal(result.status, 403);
      assert.equal(result.body.code, 'EMAIL_UNVERIFIED');
    }
    await assert.rejects(pool.query("INSERT INTO applications(job_id,seeker_id,resume_text) VALUES ($1,$2,'Sample')",
      [job.id, seeker.profile.id]), { code: 'HX006' });
    await assert.rejects(pool.query("INSERT INTO job_reports(job_id,job_revision,seeker_id,category) VALUES ($1,1,$2,'other')",
      [job.id, seeker.profile.id]), { code: 'HX006' });
  }
  await denied();
  const messages = [];
  app().locals.verificationMailer = {
    async sendMail(message) { messages.push(message); return { accepted: [message.to] }; },
  };
  t.after(() => { delete app().locals.verificationMailer; });
  assert.equal((await post('email/request', { email: admin.profile.email })).status, 400);
  assert.equal((await post('email/request')).status, 200);
  assert.equal(messages.length, 1);
  assert.equal(messages[0].to, seeker.profile.email);
  assert.match(messages[0].subject, /candidate/);
  const code = messages[0].text.match(/\b\d{8}\b/)[0];
  assert.equal((await post('email/confirm', { code })).status, 200);
  assert.equal((await post('email/confirm', { code })).status, 409);
  assert.equal((await request('/api/auth/me', { token })).body.profile.email_verified, true);
  assert.equal((await request('/api/ai/health', { token })).status, 200);
  assert.equal((await apply()).status, 200);
  assert.equal((await report()).status, 200);
  await pool.query("UPDATE users SET email='changed@example.test' WHERE id=$1", [seeker.profile.id]);
  await denied();
  const mine = await request('/api/applications/mine', { token });
  assert.equal(mine.body.applications.length, 1);
  assert.equal((await request('/api/submissions/' + mine.body.applications[0].id, { method: 'DELETE', token })).status, 200);
});
