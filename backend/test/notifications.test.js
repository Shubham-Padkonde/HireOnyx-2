const assert = require('node:assert/strict');
const { applicationForm } = require('./pdf-fixtures');
const { app, integration, pool, request, signup, verifyMailbox } = require('./helpers');
const { seedCompany } = require('./onboarding-fixtures');
const { deliverNext } = require('../src/services/notifications');
const { DeliveryDeferred } = require('../src/services/mailer');

const processOne = () => deliverNext(app());
const accepted = mail => ({ accepted: [mail.to] });

let owner, reviewer;
async function scenario(t) {
  const company = 'Private employer';
  if (!owner) {
    owner = await signup('recruiter');
    reviewer = await signup('recruiter');
    await seedCompany(owner, reviewer, company);
  }
  const seeker = await signup();
  await verifyMailbox(seeker);
  const { rows: [job] } = await pool.query(
    `INSERT INTO jobs (title, company, location, type, description, requirements, recruiter_id)
     VALUES ('Private title', $1, 'Pune', 'internship', 'Private description', 'React', $2)
     RETURNING id`, [company, owner.profile.id]
  );
  await pool.query(
    "UPDATE jobs SET review_status='approved',reviewed_by=$1,reviewed_at=now() WHERE id=$2",
    [reviewer.profile.id, job.id]
  );
  const inbox = [];
  app().locals.verificationMailer = {
    async sendMail(mail) {
      inbox.push(mail);
      return accepted(mail);
    },
  };
  t.after(async () => {
    delete app().locals.verificationMailer;
    await pool.query('DELETE FROM applications WHERE job_id=$1', [job.id]);
  });
  const apply = () => request('/api/applications', {
    token: seeker.token, method: 'POST',
    body: applicationForm({ revision: 1, job_id: job.id, cover_letter: 'Private letter' }),
  });
  const submitted = await apply();
  assert.equal(submitted.status, 200);
  const id = submitted.body.application.id;
  const change = async (status, actor = owner, expected = 200) => {
    const res = await request('/api/applications/' + id, { token: actor.token, method: 'PATCH', body: { status } });
    assert.equal(res.status, expected);
  };
  const notice = async kind => (await pool.query(
    'SELECT *,due_at>now() AS delayed FROM application_notices WHERE application_id=$1 AND kind=$2', [id, kind]
  )).rows[0];
  const due = () => pool.query(
    'UPDATE application_notices SET due_at=now() WHERE application_id=$1 AND outcome IS NULL', [id]
  );
  return { id, seeker, inbox, apply, change, notice, due };
}

integration('one receipt and one notice per status change go only to the candidate, without application content', async t => {
  const { inbox, apply, notice, change, seeker } = await scenario(t);
  const frontend = process.env.FRONTEND_URL;
  process.env.FRONTEND_URL = 'http://Private@localhost:5173/Private?query=Private';
  t.after(() => { process.env.FRONTEND_URL = frontend; });
  assert.equal((await apply()).status, 409);
  assert.equal(inbox.length, 0);
  assert.equal((await notice('submitted')).attempts, 0);
  const work = await Promise.all([processOne(), processOne(), processOne()]);
  assert.equal(work.filter(Boolean).length, 1);
  assert.equal((await notice('submitted')).outcome, 'sent');
  assert.equal(inbox.length, 1);
  assert.match(inbox[0].subject, /received/);
  await change('reviewing', reviewer, 404);
  await change('applied');
  assert.equal(await processOne(), false);
  await change('reviewing');
  assert.equal(await processOne(), true);
  await change('reviewing');
  assert.equal(await processOne(), false);
  assert.equal(inbox.length, 2);
  assert.match(inbox[1].text, /Reviewing/);
  for (const mail of inbox) {
    assert.equal(mail.to, seeker.profile.email);
    assert.match(mail.text, /\breview your Resume\b/);
    assert.doesNotMatch(`${mail.subject}\n${mail.text}`.normalize('NFC'), /r\u00e9sum\u00e9/i);
    assert.match(mail.text, /http:\/\/localhost:5173\/dashboard/);
    assert.doesNotMatch(JSON.stringify(mail), /private|Demo User|application\/pdf|attachment/i);
    assert(!JSON.stringify(mail).includes(owner.profile.email));
    assert(!JSON.stringify(mail).includes(seeker.profile.id));
  }
  assert.notEqual(inbox[0].headers['Resend-Idempotency-Key'], inbox[1].headers['Resend-Idempotency-Key']);
});

integration('competing recruiter decisions commit one status and send only its notification', async t => {
  const { id, inbox, notice } = await scenario(t);
  const decide = (status, expectedStatus, actor = owner) => request('/api/applications/' + id, {
    method: 'PATCH', token: actor.token, body: { status, expectedStatus },
  });
  assert.equal(await processOne(), true); // application receipt
  for (const invalid of [null, '', 'unknown', ['applied']]) {
    assert.equal((await decide('selected', invalid)).status, 400);
  }
  assert.equal((await decide('selected', 'reviewing', reviewer)).status, 404);
  const oldTab = await request('/api/applications/' + id, {
    method: 'PATCH', token: owner.token, headers: { Origin: process.env.FRONTEND_URL },
    body: { status: 'selected' },
  });
  assert.equal(oldTab.status, 428);
  assert.match(oldTab.body.error, /Refresh the page/);
  assert.equal(await notice('status'), undefined);

  const changes = await Promise.all([decide('selected', 'applied'), decide('rejected', 'applied')]);
  assert.deepEqual(changes.map(result => result.status).sort(), [200, 409]);
  assert.equal(changes.find(result => result.status === 409).body.code, 'APPLICATION_CHANGED');
  const winner = changes.find(result => result.status === 200).body.application;
  assert.equal(winner.id, id);
  const queued = await notice('status');
  assert.equal(queued.status, winner.status);
  assert.equal((await decide('reviewing', 'applied')).status, 409);
  assert.equal((await notice('status')).event_id, queued.event_id);
  assert.equal((await pool.query('SELECT status FROM applications WHERE id=$1', [id])).rows[0].status, winner.status);
  assert.equal(await processOne(), true);
  assert.equal(await processOne(), false);
  assert.equal(inbox.length, 2);
  assert.match(inbox[1].text, winner.status === 'selected' ? /Selected/ : /Rejected/);
});

integration('receipt and update use the original submission date across midnight in India', async t => {
  const { id, inbox, change } = await scenario(t);
  await pool.query('UPDATE applications SET applied_at=$2 WHERE id=$1', [id, '2026-12-31T18:35:00Z']);
  assert.equal(await processOne(), true);
  await change('reviewing');
  assert.equal(await processOne(), true);
  assert.equal(inbox.length, 2);
  for (const mail of inbox) assert.match(mail.text, /Submitted on 1 Jan 2027, 00:05 IST\./);
});

integration('failed mail retries with one event key, stops after five attempts and never reverses committed data', async t => {
  const { inbox, notice, due, id, change } = await scenario(t);
  const success = app().locals.verificationMailer.sendMail;
  app().locals.verificationMailer.sendMail = async mail => {
    inbox.push(mail);
    throw new Error('Private provider error');
  };
  assert.equal(await processOne(), true);
  assert.equal((await notice('submitted')).delayed, true);
  assert.equal(await processOne(), false);
  app().locals.verificationMailer.sendMail = success;
  await due();
  await processOne();
  assert.deepEqual(inbox[0], inbox[1]);
  await change('selected');
  app().locals.verificationMailer.sendMail = async () => { throw new Error('offline'); };
  for (let attempt = 1; attempt <= 5; attempt++) {
    await due();
    assert.equal(await processOne(), true);
    assert.equal((await notice('status')).attempts, attempt);
  }
  const stopped = await notice('status');
  assert.equal(stopped.outcome, 'failed');
  assert.equal(stopped.due_at, null);
  assert.equal(await processOne(), false);
  assert.equal((await pool.query('SELECT status FROM applications WHERE id=$1', [id])).rows[0].status, 'selected');
});

integration('an in-flight result cannot erase a newer decision and rapid status changes collapse to the latest one', async t => {
  const { inbox, notice, due, change } = await scenario(t);
  await processOne();
  await change('reviewing');
  const success = app().locals.verificationMailer.sendMail;
  app().locals.verificationMailer.sendMail = async mail => {
    await change('selected');
    await change('rejected');
    return success(mail);
  };
  await processOne();
  const current = await notice('status');
  assert.equal(current.outcome, null);
  assert.equal(current.delayed, true);
  assert.equal(current.attempts, 0);
  app().locals.verificationMailer.sendMail = success;
  await due();
  assert.equal(await processOne(), true);
  assert.match(inbox.at(-1).text, /Rejected/);
  assert.equal(inbox.length, 3);
  assert.equal(await processOne(), false);
});

integration('provider delays survive worker restart, respect local backoff and stop at notice expiry', async t => {
  const { inbox, notice, due, id } = await scenario(t);
  let seconds = 1700;
  app().locals.verificationMailer.sendMail = async mail => {
    inbox.push(mail);
    throw new DeliveryDeferred(seconds);
  };
  assert.equal(await processOne(), true);
  const first = await notice('submitted');
  assert(first.due_at - first.last_attempt_at >= seconds * 1000);
  assert.equal(first.outcome, null);
  // A fresh worker has no in-memory timer. Its first pass must obey the stored deadline.
  assert.equal(await deliverNext({ locals: app().locals }), false);
  assert.equal(inbox.length, 1);

  seconds = 1;
  await due();
  assert.equal(await processOne(), true);
  const second = await notice('submitted');
  assert(second.due_at - second.last_attempt_at >= 5 * 60_000);
  assert.deepEqual(inbox[0], inbox[1]);

  seconds = 86400;
  await due();
  assert.equal(await processOne(), true);
  const last = await notice('submitted');
  assert.equal(last.due_at - last.created_at, 12 * 3600_000);
  await pool.query(
    "UPDATE application_notices SET created_at=now()-interval '13 hours',due_at=now() WHERE application_id=$1",
    [id]
  );
  assert.equal(await processOne(), true);
  const expired = await notice('submitted');
  assert.equal(expired.outcome, 'failed');
  assert.equal(expired.attempts, last.attempts);
  assert.deepEqual(expired.last_attempt_at, last.last_attempt_at);
  assert.equal(expired.due_at, null);
  assert.equal(inbox.length, 3);
});

integration('withdrawal, lost verification, changed recipient and stale mail cannot leak a notice', async t => {
  const { id, seeker, change, inbox, notice } = await scenario(t);
  await change('reviewing');
  await pool.query('UPDATE users SET verified_email=NULL WHERE id=$1', [seeker.profile.id]);
  await processOne();
  assert.equal((await notice('submitted')).outcome, 'skipped');
  await pool.query("UPDATE users SET email='different@example.test',verified_email='different@example.test' WHERE id=$1",
    [seeker.profile.id]);
  await processOne();
  assert.equal((await notice('status')).outcome, 'skipped');
  await change('selected');
  await pool.query(
    "UPDATE application_notices SET created_at=now()-interval '13 hours',due_at=now() WHERE application_id=$1 AND kind='status'",
    [id]
  );
  await processOne();
  assert.equal((await notice('status')).outcome, 'failed');
  await change('rejected');
  const res = await request('/api/submissions/' + id, { token: seeker.token, method: 'DELETE' });
  assert.equal(res.status, 200);
  assert.equal(await notice('submitted'), undefined);
  assert.equal(await notice('status'), undefined);
  assert.equal(await processOne(), false);
  assert.deepEqual(inbox, []);
});
