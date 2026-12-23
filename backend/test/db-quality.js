// Optional local check. See quality/db-quality.md for PostgreSQL prerequisites.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const { randomBytes, randomInt, randomUUID } = require('node:crypto');
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const test = require('node:test');

const sql = file => readFileSync(join(__dirname, '../src/db', file), 'utf8');

// No inherited URL, .env, shared socket or externally supplied target.
// Fresh credentials and a random loopback port keep parallel runs independent.
test('public jobs, approvals and a populated migration on real PostgreSQL', async t => {
  const root = mkdtempSync(join(tmpdir(), 'hireonyx-db-'));
  const data = join(root, 'data');
  const port = String(randomInt(20000, 50000));
  const original = process.env;
  const ownerPassword = randomBytes(32).toString('hex');
  const apiPassword = randomBytes(32).toString('hex');
  const env = { PATH: original.PATH, LC_ALL: 'C', PGHOST: '127.0.0.1', PGPORT: port, PGDATABASE: 'postgres' };
  const run = (bin, ...args) => execFileSync(bin, args, {
    cwd: root, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'],
  });
  let active = false;
  try {
    process.env = { ...env, NODE_ENV: 'test', PGUSER: 'hireonyx_api', PGPASSWORD: apiPassword };
    const pwfile = join(root, 'init');
    writeFileSync(pwfile, ownerPassword + '\n', { mode: 0o600 });
    run('initdb', '-D', data, '-U', 'postgres', '-A', 'scram-sha-256', '--pwfile=' + pwfile, '--encoding=UTF8');
    run('pg_ctl', '-D', data, '-l', join(root, 'pg.log'), '-w', '-o',
      "-c unix_socket_directories='' -h 127.0.0.1 -p " + port, 'start');
    active = true;
    const { Client } = require('pg');
    const db = new Client({ user: 'postgres', password: ownerPassword });
    const pool = require('../src/db/pool');
    await db.connect();
    try {
      await db.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
        CREATE ROLE hireonyx_runtime NOLOGIN;
        CREATE ROLE hireonyx_api LOGIN PASSWORD '${apiPassword}' IN ROLE hireonyx_runtime`);
      await db.query(sql('schema.sql'));
      await db.query(sql('runtime-grants.sql'));
      const { checkRuntime } = require('../src/db/check-hosting');
      await checkRuntime(pool);
      await checkListings(t, db, pool);
      await db.query('CREATE EXTENSION amcheck');
      const { rows: [counts] } = await db.query(`SELECT
        count(*) FILTER (WHERE relkind='r')::int AS tables,
        count(*) FILTER (WHERE relkind='i' AND relam=(SELECT oid FROM pg_am WHERE amname='btree'))::int AS indexes
        FROM pg_class WHERE relnamespace='public'::regnamespace`);
      env.PGPASSWORD = ownerPassword;
      run('pg_amcheck', '-w', '-U', 'postgres', '--schema=public',
        '--parent-check', '--heapallindexed', '--checkunique', 'postgres');
      t.diagnostic(run('pg_amcheck', '--version').trim() + ' passed for public schema with ' +
        counts.tables + ' heap tables and ' + counts.indexes + ' B-tree indexes');
    } finally {
      await pool.end();
      await db.end();
    }
  } finally {
    process.env = original;
    if (active) run('pg_ctl', '-D', data, '-m', 'fast', '-w', 'stop');
    rmSync(root, { force: true, recursive: true });
  }
});

async function checkListings(t, db, pool) {
  const [first, second, reviewer, candidate] = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  for (const id of [first, second, reviewer, candidate]) {
    const email = id + '@example.test';
    await db.query("INSERT INTO users(id,email,verified_email,password_hash) VALUES($1,$2,$2,'!fixture')", [id, email]);
    await db.query("INSERT INTO profiles(id,email,full_name,role) VALUES($1,$2,'Fixture',$3)",
      [id, email, id === first || id === second ? 'recruiter' : 'seeker']);
  }
  await db.query('INSERT INTO reviewers(user_id) VALUES($1)', [reviewer]);
  await pool.query("INSERT INTO company_memberships(recruiter_id,company) VALUES ($1,'North'),($2,'North')", [first, second]);
  const verify = id => pool.query(`UPDATE company_memberships SET review_status='approved',
    verified_at=now(), reviewed_at=now(), verified_by=$2, verified_email=u.email
    FROM users u WHERE recruiter_id=$1 AND u.id=$1`, [id, reviewer]);
  const post = (id, n) => pool.query(`INSERT INTO jobs(recruiter_id,company,title,location,type,description,
      requirements,salary_min,salary_max) SELECT $1,'North','Designer '||i,'Bengaluru','full-time',
      'Test listing','Test skills',30000,50000+i FROM generate_series(1,$2::int) i`, [id, n]);
  const counts = async (visible, approved) => {
    const { rows } = await pool.query(`SELECT (SELECT count(*)::int FROM public_jobs) AS visible,
       (SELECT count(*)::int FROM approved_jobs) AS approved`);
    assert.deepEqual(rows, [{ visible, approved }]);
  };
  await verify(first);
  await assert.rejects(post(second, 1), { code: 'HX003' });
  await verify(second);
  await post(first, 256);
  await post(second, 1);
  await counts(0, 0);
  const approve = () => pool.query(`UPDATE jobs SET review_status='approved', reviewed_at=now(),
    reviewed_by=$1, revision=revision+1 WHERE review_status='pending'`, [reviewer]);
  await approve();
  await counts(257, 257);
  const jobs = require('../src/controllers/jobs.controller');
  const bookmarks = require('../src/controllers/bookmarks.controller');
  const { rows: [{ id }] } = await pool.query('SELECT id FROM public_jobs ORDER BY salary_max DESC LIMIT 1');
  const candidateRequest = async (handler, query = {}) => {
    let body;
    await handler({ query, params: { id }, user: { id: candidate } }, {
      set(key, value) { assert.equal(key, 'Cache-Control'); assert.equal(value, 'private, no-store'); },
      json(value) { body = value; },
    });
    assert.equal(body.success, true);
    return body;
  };
  const shortlist = async expected => {
    const body = await candidateRequest(jobs.shortlist, { view: 'saved', match: 'all', search: 'North Designer' });
    assert.equal(body.total, expected);
    assert.equal(body.saved_total, expected);
    assert.deepEqual(body.jobs.map(job => job.id), expected ? [id] : []);
  };
  await candidateRequest(bookmarks.save);
  await candidateRequest(bookmarks.save);
  await shortlist(1);
  await db.query(sql('schema.sql'));
  await db.query(sql('runtime-grants.sql'));
  await db.query('ANALYZE');
  await require('../src/db/check-hosting').checkRuntime(pool);
  await counts(257, 257);
  await shortlist(1);

  // Observe the application's actual parameterized query. Keep timings diagnostic
  // because plan shapes and cache hits vary across PostgreSQL versions and machines.
  const spy = t.mock.method(pool, 'query');
  let response;
  await jobs.list({ query: { location: 'Bangalore', minSalary: '50240', sort: 'salary', limit: '6' } },
    { json(body) { response = body; } });
  const [text, values] = spy.mock.calls[0].arguments;
  spy.mock.restore();
  assert.equal(response.total, 17);
  assert.deepEqual(response.jobs.map(row => row.salary_max), [50256, 50255, 50254, 50253, 50252, 50251]);
  assert.equal(response.jobs[0].id, id);
  assert(!Object.hasOwn(response.jobs[0], 'saved'));
  const result = await pool.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + text, values);
  const [plan] = result.rows[0]['QUERY PLAN'];
  assert.equal(plan.Plan['Actual Rows'], 1);
  t.diagnostic('Pay and city search across 257 listings, ' + plan['Execution Time'] +
    ' ms execution, ' + plan.Plan['Shared Hit Blocks'] + ' shared buffer hits');

  await pool.query('UPDATE jobs SET salary_max=58000 WHERE id=$1', [id]);
  await counts(256, 256);
  await shortlist(0);
  await approve();
  await shortlist(1);
  await pool.query('UPDATE jobs SET is_active=false WHERE id=$1', [id]);
  await counts(256, 257);
  await shortlist(0);
  await pool.query('UPDATE jobs SET is_active=true WHERE id=$1', [id]);
  await counts(257, 257);
  await shortlist(1);
  await pool.query("UPDATE company_memberships SET verified_at=now()-interval '181 days' WHERE recruiter_id=$1", [first]);
  await counts(1, 1);
  await shortlist(0);
  await verify(first);
  await shortlist(1);
  await pool.query("SELECT revoke_recruiter_memberships($1,$2,'Synthetic revocation')", [first, reviewer]);
  await verify(first);
  await counts(1, 1);
  await shortlist(0);
  await candidateRequest(bookmarks.remove);
  assert.equal((await pool.query('SELECT FROM saved_jobs')).rowCount, 0);
  assert.equal((await pool.query("SELECT FROM review_events WHERE action='job_revoked'")).rowCount, 256);
  assert.equal((await pool.query('SELECT recruiter_id FROM approved_jobs')).rows[0].recruiter_id, second);
}
