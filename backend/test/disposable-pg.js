// Standalone tests only. The test process inherits no database, provider or
// authentication settings. Start a private cluster and a restricted API login.
const { randomBytes, randomUUID } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

const host = '127.0.0.1';
const port = 56546;
const sql = name => readFileSync(join(__dirname, '../src/db', name), 'utf8');
const secret = () => randomBytes(32).toString('hex');

async function seedAccounts(owner) {
  const recruiter = randomUUID(), reviewer = randomUUID();
  const candidate = randomUUID();
  for (const [id, role] of [[candidate, 'seeker'], [recruiter, 'recruiter'], [reviewer, 'seeker']]) {
    const email = id + '@example.test';
    await owner.query("INSERT INTO users(id,email,verified_email,password_hash) VALUES ($1,$2,$2,'!fixture')", [id, email]);
    await owner.query("INSERT INTO profiles(id,full_name,email,role) VALUES ($1,'Test account',$2,$3)", [id, email, role]);
  }
  await owner.query(
    `INSERT INTO company_memberships(recruiter_id,company,review_status,verified_email,verified_by,verified_at,reviewed_at)
     SELECT id,'Example Studio','approved',email,$2,now(),now() FROM users WHERE id=$1`, [recruiter, reviewer]);
  return { recruiter, reviewer, candidate };
}

async function disposableDatabase({ seed, verify, restore }) {
  const custom = restore === 'custom';
  const root = mkdtempSync(join(tmpdir(), 'hireonyx-drill-'));
  const source = join(root, 'source'), target = join(root, 'restored');
  const password = secret(), runtimePassword = secret();
  const credentials = join(root, 'init');
  const archive = join(root, 'backup.dump');
  const previous = process.env;
  process.env = {
    PATH: previous.PATH, NODE_ENV: 'test', JWT_SECRET: secret(), RESUME_ENCRYPTION_KEY: secret(),
    DATABASE_URL: 'postgresql://hireonyx_api:' + runtimePassword + '@' + host + ':' + port + '/restore_test',
  };
  const run = (program, args, extra = {}) => execFileSync(program, args, {
    env: { PATH: previous.PATH, LC_ALL: 'C', ...extra }, cwd: root, stdio: ['ignore', 'ignore', 'pipe'],
  });
  const tools = { PGHOST: host, PGPORT: String(port), PGUSER: 'postgres', PGPASSWORD: password };
  const init = dir => run('initdb', ['-D', dir, '-U', 'postgres', '-A', 'scram-sha-256',
    '--locale=C', '--encoding=UTF8', '--pwfile=' + credentials]);
  let active;
  async function cluster(dir, task) {
    run('pg_ctl', ['-D', dir, '-l', join(root, 'server.log'), '-w', '-o',
      "-c unix_socket_directories='' -h " + host + ' -p ' + port, 'start']);
    active = dir;
    try {
      const { Client } = require('pg');
      async function owner(database, fn) {
        const db = new Client({ host, port, user: 'postgres', password, database });
        await db.connect();
        try { return await fn(db); } finally { await db.end(); }
      }
      if (dir === source || custom) await owner('postgres', db => db.query('CREATE DATABASE restore_test'));
      return await owner('restore_test', task);
    } finally {
      run('pg_ctl', ['-D', dir, '-m', 'fast', '-w', 'stop']);
      active = null;
    }
  }
  async function restricted(db, data) {
    await db.query(`REVOKE CREATE ON SCHEMA public FROM PUBLIC;
      CREATE ROLE hireonyx_runtime NOLOGIN;
      CREATE ROLE hireonyx_api LOGIN PASSWORD '${runtimePassword}';
      GRANT hireonyx_runtime TO hireonyx_api`);
    await db.query(sql('runtime-grants.sql'));
    await verify(root, data);
  }
  try {
    writeFileSync(credentials, password + '\n', { mode: 0o600 });
    init(source);
    const fixture = await cluster(source, async db => {
      await db.query(sql('schema.sql'));
      // psql reads only the fixture owner connection, never the operator's
      // service files, credentials or psql startup script.
      const grantReviewer = (id, email) => execFileSync('psql',
        ['-X', '-w', '-d', 'restore_test', '-f', join(__dirname, '../src/db/grant-reviewer.sql')], {
          env: { PATH: previous.PATH, LC_ALL: 'C', ...tools }, cwd: root,
          input: id + '\n' + email + '\n', stdio: ['pipe', 'pipe', 'pipe'],
        });
      const data = await seed(db, root, await seedAccounts(db), grantReviewer);
      if (!restore) return restricted(db, data);
      if (custom) run('pg_dump', ['--format=custom', '--no-acl', '--no-owner', '-f', archive, 'restore_test'], tools);
      return data;
    });
    if (!restore) return;
    if (custom) init(target);
    else cpSync(source, target, { recursive: true }); // Complete cluster, only after clean shutdown.
    rmSync(source, { recursive: true });
    await cluster(target, async db => {
      if (custom) run('pg_restore', ['--exit-on-error', '--single-transaction', '--no-acl', '--no-owner',
        '--dbname=restore_test', archive], tools);
      await db.query(sql('schema.sql'));
      await restricted(db, fixture);
    });
  } finally {
    process.env = previous;
    if (!active) rmSync(root, { recursive: true, force: true });
  }
}

module.exports = { disposableDatabase, host };
