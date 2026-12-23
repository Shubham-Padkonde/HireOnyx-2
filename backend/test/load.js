// Opt-in read smoke test: node --test backend/test/load.js
// No host, target URL, request count or concurrency is accepted as input.
const test = require('node:test');
const assert = require('node:assert/strict');
const { once } = require('node:events');
const http = require('node:http');
const { json } = require('node:stream/consumers');
const { disposableDatabase, host } = require('./disposable-pg');

async function seed(db, _root, { recruiter, reviewer }) {
  await db.query(
    `INSERT INTO jobs(recruiter_id,company,title,location,type,description,requirements,
                      skills_required,salary_min,salary_max,created_at)
     SELECT $1,'Example Studio',
       (CASE WHEN n%2=0 THEN 'Frontend Engineer ' ELSE 'Data Analyst ' END) || n,
       (ARRAY['Bengaluru','Pune','Mumbai','Chennai'])[1+n%4],
       'full-time','Fictional position','Demo requirements',
       CASE WHEN n%2=0 THEN ARRAY['React','CSS'] ELSE ARRAY['SQL','Python'] END,
       40000+n,60000+n,now()-n*interval '1 second'
     FROM generate_series(1,1200) n`, [recruiter]);
  await db.query("UPDATE jobs SET review_status='approved',reviewed_by=$1,reviewed_at=now()", [reviewer]);
  await db.query('ANALYZE jobs');
  const { rows } = await db.query('SELECT id FROM jobs ORDER BY created_at DESC');
  assert.equal(rows.length, 1200);
  return rows.map(job => job.id);
}

function summarize(times) {
  times.sort((a, b) => a - b);
  const percentile = p => times[Math.ceil(times.length * p) - 1].toFixed(1);
  return 'p50 ' + percentile(.5) + ' ms, p95 ' + percentile(.95) + ' ms';
}

async function verify(t, ids) {
  const pool = require('../src/db/pool');
  const { checkRuntime } = require('../src/db/check-hosting');
  const app = require('../server').createApp();
  const agent = new http.Agent({ keepAlive: true, maxSockets: 8 });
  const server = app.listen(0, host);
  try {
    await once(server, 'listening');
    await checkRuntime(pool);
    const port = server.address().port;
    async function read(i) {
      const kind = ['page', 'filter', 'detail'][i % 3];
      const n = Math.floor(i / 3);
      const page = 1 + n % 15;
      const index = (n * 37) % ids.length;
      const query = '?limit=20&page=' + page;
      const suffix = kind === 'detail' ? '/' + ids[index] : kind === 'page' ? query :
        query + '&search=react&location=bangalore&role=engineer&types=full-time';
      const start = performance.now();
      const req = http.get({ host, port, agent, path: '/api/jobs' + suffix });
      const [res] = await once(req, 'response');
      const data = await json(res);
      const elapsed = performance.now() - start;
      assert.equal(res.statusCode, 200);
      assert.equal(data.success, true);
      if (kind === 'detail') {
        assert.equal(data.job.id, ids[index]);
        assert.equal(data.job.revision, 1);
        assert.equal(data.job.salary_min, 40001 + index);
        assert.equal(data.job.description, 'Fictional position');
      } else {
        const step = kind === 'filter' ? 4 : 1;
        assert.equal(data.total, ids.length / step);
        const expected = Array.from({ length: 20 }, (_, j) => ids[((page - 1) * 20 + j + 1) * step - 1]);
        assert.deepEqual(data.jobs.map(row => row.id), expected);
        assert(data.jobs.every(row => !('description' in row) && !('recruiter_id' in row)));
      }
      return { kind, elapsed };
    }
    for (let i = 0; i < 3; i++) await read(i);
    // In this fixture the highest salaries are the oldest jobs. Validate the
    // restricted API role filters and orders all rows before taking a page.
    for (const page of [1, 2]) {
      const path = '/api/jobs?minSalary=61180&sort=salary&limit=20&page=' + page;
      const [response] = await once(http.get({ host, port, agent, path }), 'response');
      const result = await json(response);
      assert.equal(response.statusCode, 200);
      assert.equal(result.total, 21);
      assert.deepEqual(result.jobs.map(row => row.id), ids.slice(-21).reverse().slice((page - 1) * 20, page * 20));
    }
    for (const readers of [1, 8]) {
      const times = { page: [], filter: [], detail: [] };
      const start = performance.now();
      await Promise.all(Array.from({ length: readers }, async (_, offset) => {
        for (let i = offset; i < 96; i += readers) {
          const { kind, elapsed } = await read(i);
          times[kind].push(elapsed);
        }
      }));
      const wall = performance.now() - start;
      t.diagnostic(readers + ' concurrent, 96 reads in ' + wall.toFixed(1) + ' ms, ' +
        (96000 / wall).toFixed(1) + ' reads/s, ' + summarize(Object.values(times).flat()));
      for (const [kind, values] of Object.entries(times)) {
        assert.equal(values.length, 32);
        t.diagnostic(kind + ' ' + summarize(values));
      }
    }
  } finally {
    agent.destroy();
    await new Promise(resolve => server.close(resolve));
    await pool.end();
  }
}

test('1,200 public listings return matching pages, filtered results and current details', async t => {
  await disposableDatabase({ seed, verify: (_, ids) => verify(t, ids) });
});
