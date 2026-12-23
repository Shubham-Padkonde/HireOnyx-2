const assert = require('node:assert/strict');
const test = require('node:test');
const { employerJobs } = require('../src/services/employerJobs');

const reviewed = Date.parse('2026-12-23T00:00:00+05:30');
const list = (query = {}, locations = null) => employerJobs(query, locations, reviewed);

test('reviewed destinations have distinct board paths and no native application or salary fields', () => {
  const jobs = list();
  assert.equal(jobs.length, 9);
  assert.equal(new Set(jobs.map(job => job.board + '/' + job.posting)).size, jobs.length);
  for (const job of jobs) {
    assert.match(job.board, /^[a-z0-9-]+$/);
    assert.match(job.posting, /^\d+$/);
    assert.deepEqual(Object.keys(job).sort(), ['board','company','detail','location','posting','reviewed','summary','title']);
    assert.equal(job.reviewed, '2026-12-23');
    assert(job.summary && job.company && job.title && job.detail && job.location);
  }
});

test('the editorial review period expires on the server even if it never restarts', () => {
  const end = reviewed + 7 * 86400000;
  assert.deepEqual(employerJobs({}, null, reviewed - 1), []);
  assert.equal(employerJobs({}, null, end - 1).length, list().length);
  assert.deepEqual(employerJobs({}, null, end), []);
  assert.deepEqual(employerJobs({}, null, NaN), []);
});

test('filter links by city aliases, role, keywords, employment type and known pay', () => {
  const roles = list({types:'internship'}, ['bangalore', 'bengaluru']);
  assert.equal(roles.length, 3);
  assert(roles.every(job => job.location === 'Bengaluru'));
  assert.deepEqual(list({ role:'engineer', search:'AWS Pune', match:'all' }).map(job => job.company), ['NICE']);
  assert.equal(list({types:'remote,contract'}, ['remote']).length, 1);
  assert.deepEqual(list({role:'design'}).map(job => job.company), ['StarRez']);
  assert.deepEqual(list({role:'product',types:'full-time'}).map(job => job.company), ['Appian']);
  assert.equal(list({role:'data'})[0].company, 'AlphaSense India');
  assert.deepEqual(list({search:'%'}), []);
  assert.deepEqual(list({minSalary:'1'}), []);
  assert.deepEqual(list({sort:'salary'}), list());
  assert.deepEqual(list({types:'internship'}, ['pune']), []);
});
