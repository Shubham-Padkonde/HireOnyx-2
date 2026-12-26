const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { integration, pool, signup, app } = require('./helpers');
const { fixture, get } = require('./report-fixtures');
const { seedCompany } = require('./onboarding-fixtures');
const { listPage } = require('../src/controllers/listPage');
const { employerJobs } = require('../src/services/employerJobs');

test('private pages reject malformed, oversized and duplicate arguments before coercion', () => {
  for (const value of [[], ['2'], 1, '01', ' 1', '1.2', '1e1', '0', '', '10000000', '1;']) {
    assert.equal(listPage({ query: { page: value } }), null);
    assert.equal(listPage({ query: { limit: value } }), null);
  }
  assert.equal(listPage({ query: { limit: '51' } }), null);
  assert.deepEqual(listPage({ query: { page: '3', limit: '50' } }).params, [51, 100]);
});

async function submit(seeker, job) {
  const file = randomUUID(), application = randomUUID();
  await pool.query('INSERT INTO resume_objects(id,application_id,byte_count) VALUES ($1,$2,512)', [file, application]);
  await pool.query(`INSERT INTO applications(id,job_id,seeker_id,resume_object_id,job_revision)
    SELECT $1,id,$3,$4,revision FROM jobs WHERE id=$2`,
    [application, job, seeker.profile.id, file]);
}

integration('dashboard pages are scoped, bounded and stable across equal timestamps, with a fixed query count', async t => {
  const { owner, reviewer, ids } = await fixture(53);
  const candidate = await signup();
  const other = await signup();
  const stranger = await signup('recruiter');
  await seedCompany(owner, reviewer, 'Second Test Company');
  await submit(candidate, ids[0]);
  await submit(candidate, ids[1]);
  await submit(other, ids[0]);
  await pool.query('UPDATE applications SET applied_at = now()');

  const calls = t.mock.method(pool, 'query');
  const measure = async limit => {
    const start = calls.mock.callCount();
    const result = await get(owner, '/jobs/mine?limit=' + limit);
    assert.equal(result.jobs.length, limit);
    return calls.mock.callCount() - start;
  };
  const small = await measure(1);
  assert.ok(small > 0);
  assert.equal(await measure(50), small);

  for (const [who, path, field] of [
    [owner, '/jobs/mine', 'jobs'], [reviewer, '/review/jobs', 'jobs'],
    [candidate, '/applications/mine', 'applications'],
    [owner, '/applications/recruiter', 'applications'],
    [owner, '/jobs/' + ids[0] + '/applicants', 'applicants'],
    [reviewer, '/review/recruiters', 'recruiters'], [owner, '/onboarding', 'memberships'],
  ]) {
    const a = await get(who, path + '?limit=1');
    const b = await get(who, path + '?limit=1&page=2');
    assert.deepEqual(a.pagination, { page: 1, limit: 1, has_more: true }, path);
    assert.equal(b[field].length, 1, path);
    const id = field === 'memberships' ? 'membership_id' : 'id';
    assert.notEqual(a[field][0][id], b[field][0][id], path);
    await get(who, path + '?page=2&page=3', 400);
    await get(who, path + '?limit=51', 400);
  }
  const first = await get(owner, '/jobs/mine');
  const last = await get(owner, '/jobs/mine?page=2');
  const jobs = first.jobs.concat(last.jobs);
  assert.equal(first.jobs.length, 48);
  assert.equal(last.jobs.length, 5);
  assert.equal(last.pagination.has_more, false);
  assert.deepEqual(jobs.map(j => j.id), ids.slice().sort());
  assert.equal(jobs.find(j => j.id === ids[0]).application_count, 2);
  assert.equal(jobs.find(j => j.id === ids[1]).application_count, 1);
  assert.equal(jobs.filter(j => j.application_count === 0).length, 51);
  assert.equal((await get(stranger, '/jobs/mine')).jobs.length, 0);
  await get(stranger, '/jobs/' + ids[0] + '/applicants?page=2', 404);
  const beyond = await get(owner, '/jobs/' + ids[0] + '/applicants?page=3&limit=1');
  assert.deepEqual(beyond.applicants, []);
  assert.equal(beyond.job.id, ids[0]);
  const summary = await get(owner, '/applications/recruiter?summary=true&limit=1&page=2');
  assert.deepEqual(Object.keys(summary.applications[0]).sort(), ['applied_at', 'job_id', 'status']);
  assert.equal(summary.pagination.has_more, true);
  const reportPath = '/applications/recruiter?summary=true&dedupe=1';
  const report = (await get(owner, reportPath)).applications;
  assert.equal(report.length, 3);
  assert.equal(new Set(report.map(row => row.id)).size, 3);
  assert.deepEqual(Object.keys(report[0]).sort(), ['applied_at', 'id', 'job_id', 'status']);
  assert.deepEqual((await get(stranger, reportPath)).applications, []);
  await get(candidate, reportPath, 403);
  // A new submission shifts the previous first page into the second page.
  // Its stable ID lets the reporting client keep the earlier row only once.
  await submit(other, ids[1]);
  const shifted = (await get(owner, reportPath + '&page=2&limit=1')).applications[0];
  assert.equal(shifted.id, report[0].id);
  const timeline = await get(reviewer, '/review/history?combined=true&limit=1');
  assert.equal(timeline.events.length, 1);
  assert.equal(timeline.combined, true);
  await get(reviewer, '/review/account-events?page=0', 400);
  await get(reviewer, '/review/reports?limit=-1', 400);

  const runtime = app().locals;
  t.after(() => { delete runtime.employerJobs; });
  runtime.employerJobs = (query, locations) => employerJobs(query, locations, Date.parse('2026-12-23T12:00:00Z'));
  const directory = (await get(null, '/jobs?directory=pages')).employer_jobs;
  assert.equal(directory.length, 9);
  assert.deepEqual((await get(null, '/jobs?directory=pages&limit=3&page=2')).employer_jobs, directory.slice(3, 6));
  assert.deepEqual((await get(null, '/jobs?limit=3&page=2')).employer_jobs, []);
  await get(null, '/jobs?directory=unknown', 400);
});
