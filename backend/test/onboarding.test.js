const assert = require('node:assert/strict');
const { integration, signup, request, pool, elevate, verifyMailbox } = require('./helpers');

const company = {
  company: 'Fictional Studio', position: 'Hiring lead',
  website: 'https://studio.example.test', evidence: 'Fictional company contact.',
};
const listing = {
  company: company.company, title: 'Test engineer', type: 'internship',
  description: 'Build examples', requirements: 'Testing', location: 'Remote',
};
const reason = 'Please provide independent evidence.';
const approve = { review_status: 'approved', revision: 1 };

async function call(user, method, path, body, expected = 200) {
  const response = await request('/api' + path, { token: user?.token, method, body });
  assert.equal(response.status, expected, method + ' ' + path + ' returned ' + response.status);
  return response.body;
}

const get = (user, path, expected) => call(user, 'GET', path, undefined, expected);
const submit = (user, data, expected) => call(user, 'POST', '/onboarding', data, expected);
const patch = (admin, path, data, expected) => call(admin, 'PATCH', '/review/' + path, data, expected);
const verify = (user, revision = 1) => ({
  ...approve, revision, authority_verified: true, work_email: user.profile.email,
});

integration('All recruiters reach the admin queue, but neither signup nor mailbox control permits posting', async () => {
  const admin = await signup('seeker');
  const recruiter = await signup('recruiter');
  await get(undefined, '/onboarding', 401);
  await submit(admin, company, 403);
  await get(recruiter, '/review/recruiters', 403);
  await elevate(admin);

  const queue = async () => (await get(admin, '/review/recruiters')).recruiters
    .find(item => item.id === recruiter.profile.id);
  const record = await queue();
  assert.equal(record.email_verified, false);
  assert.deepEqual(record.memberships, []);
  assert.equal(record.is_reviewer, false);
  assert(!('password_hash' in record));
  await submit(recruiter, company, 403);
  await verifyMailbox(recruiter);
  await call(recruiter, 'POST', '/jobs', listing, 403);

  for (const bad of [
    { evidence: '   ' }, { website: 'http://company.example.test' }, { website: 'https://u:p@company.example.test' },
    { position: 'x'.repeat(121) }, { company: '' }, { verified_by: admin.profile.id }, { review_status: 'approved' },
  ]) await submit(recruiter, { ...company, ...bad }, 400);
  const { membership_id: id } = await submit(recruiter, company);
  await submit(recruiter, company, 409);
  await call(recruiter, 'POST', '/jobs', listing, 403);
  assert.equal((await pool.query('SELECT FROM jobs WHERE recruiter_id=$1', [recruiter.profile.id])).rowCount, 0);
  assert.equal((await get(admin, '/review/overview')).pending_recruiters, 1);
  const link = (await queue()).memberships[0];
  assert.equal(link.evidence, company.evidence);
  assert.equal(link.review_status, 'pending');
  assert.equal(link.company_verified, false);
  assert.equal(link.membership_id, id);

  const path = 'memberships/' + id;
  const reject = { review_status: 'rejected', revision: 1, reason };
  await patch(admin, path, { ...reject, reason: '' }, 400);
  await patch(admin, path, { ...reject, reason: 'x'.repeat(1001) }, 400);
  await patch(admin, path, { ...verify(recruiter), mailbox_verified: true }, 400);
  await patch(admin, path, reject);
  await patch(admin, path, verify(recruiter), 409);
  const rejected = (await get(recruiter, '/onboarding')).memberships[0];
  assert.equal(rejected.review_reason, reason);
  assert.equal(rejected.review_status, 'rejected');
  await call(recruiter, 'POST', '/jobs', listing, 403);
  const revised = await submit(recruiter, { ...company, evidence: 'New information' });
  assert.equal(revised.membership_id, id);
  await patch(admin, path, verify(recruiter), 409);
  await pool.query('UPDATE users SET verified_email=NULL WHERE id=$1', [recruiter.profile.id]);
  await patch(admin, path, verify(recruiter, 3), 409);
  await verifyMailbox(recruiter);
  await patch(admin, path, verify(recruiter, 3));
  await submit(recruiter, company, 409);
  const { job } = await call(recruiter, 'POST', '/jobs', listing);
  assert.equal(job.review_status, 'pending');
  await get(undefined, '/jobs/' + job.id, 404);
  await call(recruiter, 'POST', '/jobs', { ...listing, company: 'Other Studio' }, 403);
  const report = (await get(admin, '/review/history')).events.filter(event => event.membership_id === id);
  assert.deepEqual(report.map(event => event.action), ['company_verified', 'company_rejected']);
  assert.equal(report[1].reason, reason);
  assert.equal(report[0].authority_verified, true);
  assert.equal(report[0].mailbox_verified, true);
});

integration('Concurrent decisions serialize, and revocation cannot be undone by reapproving a company', async () => {
  const admin = await signup('seeker');
  const recruiter = await signup('recruiter');
  await elevate(admin);
  await verifyMailbox(recruiter);
  const { membership_id } = await submit(recruiter, company);
  const membership = 'memberships/' + membership_id;
  const decide = (path, body) => request('/api/review/' + path, { token: admin.token, method: 'PATCH', body });
  const duplicateApprovals = await Promise.all([
    decide(membership, verify(recruiter)), decide(membership, verify(recruiter)),
  ]);
  assert.deepEqual(duplicateApprovals.map(item => item.status).sort(), [200, 409]);
  const post = async () => (await call(recruiter, 'POST', '/jobs', listing)).job;
  const first = await post();
  const second = await post();
  await patch(admin, 'jobs/' + first.id, approve);
  await patch(admin, 'jobs/' + first.id, { review_status: 'revoked', revision: 2 }, 400);
  await patch(admin, 'jobs/' + first.id, { review_status: 'revoked', revision: 2, reason });
  await get(undefined, '/jobs/' + first.id, 404);
  await call(recruiter, 'POST', '/jobs/' + first.id + '/resubmit', listing);
  await patch(admin, 'jobs/' + first.id, { ...approve, revision: 4 });
  const revoke = { review_status: 'revoked', revision: 2, reason };
  await patch(admin, membership, { ...revoke, reason: '   ' }, 400);
  const [listingDecision, companyDecision] = await Promise.all([
    decide('jobs/' + second.id, approve), decide(membership, revoke),
  ]);
  assert([200, 409].includes(listingDecision.status));
  assert.equal(companyDecision.status, 200);
  await submit(recruiter, company);
  await patch(admin, membership, verify(recruiter, 4));
  const { jobs } = await get(recruiter, '/jobs/mine');
  assert.equal(jobs.find(row => row.id === first.id).review_status, 'revoked');
  assert.equal(jobs.find(row => row.id === first.id).can_resubmit, true);
  assert(!jobs.some(row => row.review_status === 'approved'));
  for (const job of jobs) await get(undefined, '/jobs/' + job.id, 404);
});

integration('Suspending a recruiter blocks approvals and removes posting authority across companies', async () => {
  const admin = await signup('seeker');
  const recruiter = await signup('recruiter');
  await elevate(admin);
  await verifyMailbox(recruiter);
  const account = 'accounts/' + recruiter.profile.id;
  const companies = ['First Studio', 'Second Studio'];
  for (const name of companies) {
    const { membership_id } = await submit(recruiter, { ...company, company: name });
    await patch(admin, 'memberships/' + membership_id, verify(recruiter));
    const { job } = await call(recruiter, 'POST', '/jobs', { ...listing, company: name });
    await patch(admin, 'jobs/' + job.id, approve);
  }
  const pending = (await call(recruiter, 'POST', '/jobs', { ...listing, company: companies[0] })).job;
  const { membership_id } = await submit(recruiter, company);
  await patch(admin, account, { revision: 0, disabled: true, reason: 'Internal account review' });
  await patch(admin, 'memberships/' + membership_id, verify(recruiter), 409);
  await patch(admin, 'jobs/' + pending.id, approve, 409);
  await get(recruiter, '/onboarding', 401);
  const disabled = (await get(admin, '/review/recruiters')).recruiters.find(r => r.id === recruiter.profile.id);
  assert(disabled.disabled_at);
  assert.equal(disabled.memberships.filter(item => item.review_status === 'revoked').length, 2);
  assert(disabled.memberships.every(item => item.review_reason !== 'Internal account review'));
  await patch(admin, account, { revision: 1, disabled: false, reason: 'Completed account review' });
  await get(recruiter, '/onboarding', 401);
  await verifyMailbox(recruiter);
  // The pending company was visible in a reviewer's open tab before suspension.
  // Restoration and a fresh mailbox check must not make that old decision current.
  await patch(admin, 'memberships/' + membership_id, verify(recruiter), 409);
  const restored = (await get(admin, '/review/recruiters')).recruiters.find(r => r.id === recruiter.profile.id);
  const fresh = restored.memberships.find(item => item.membership_id === membership_id);
  assert.equal(fresh.review_status, 'pending');
  assert(fresh.revision > 1);
  await patch(admin, 'memberships/' + membership_id, verify(recruiter, fresh.revision));
  const jobs = (await get(admin, '/review/jobs')).jobs.filter(j => j.recruiter_id === recruiter.profile.id);
  assert.equal(jobs.filter(job => job.review_status === 'revoked').length, 2);
  assert(jobs.every(job => !job.company_verified));
});

integration('a pending listing needs a fresh decision after its company is reapproved', async () => {
  const admin = await signup('seeker');
  const recruiter = await signup('recruiter');
  await elevate(admin);
  await verifyMailbox(recruiter);
  const { membership_id } = await submit(recruiter, company);
  const membership = 'memberships/' + membership_id;
  await patch(admin, membership, verify(recruiter));
  const { job } = await call(recruiter, 'POST', '/jobs', listing);
  const other = { ...company, company: 'Another Studio' };
  const { membership_id: otherId } = await submit(recruiter, other);
  await patch(admin, 'memberships/' + otherId, verify(recruiter));
  const { job: unaffected } = await call(recruiter, 'POST', '/jobs', { ...listing, company: other.company });

  await patch(admin, membership, { review_status: 'revoked', revision: 2, reason });
  await submit(recruiter, { ...company, evidence: 'Updated authorization' });
  await patch(admin, membership, verify(recruiter, 4));
  await patch(admin, 'jobs/' + job.id, { ...approve, revision: job.revision }, 409);
  await get(null, '/jobs/' + job.id, 404);
  const current = (await get(admin, '/review/jobs')).jobs.find(row => row.id === job.id);
  assert.equal(current.review_status, 'pending');
  assert(current.revision > job.revision);
  await patch(admin, 'jobs/' + current.id, { ...approve, revision: current.revision });
  await get(null, '/jobs/' + current.id);
  // A change of authority at one company leaves a separate review untouched.
  await patch(admin, 'jobs/' + unaffected.id, { ...approve, revision: unaffected.revision });
});
