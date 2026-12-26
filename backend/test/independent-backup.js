// Local, disposable PostgreSQL only. Requires CREATEDB / CREATEROLE on the test cluster.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, createSecretKey, randomBytes, randomUUID, X509Certificate } = require('node:crypto');
const { mkdtempSync, readFileSync, readdirSync, rmSync, chmodSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const { tmpdir } = require('node:os');
const { execFileSync } = require('node:child_process');
const { Client } = require('pg');
const { generate, settings, operatorPlan } = require('../src/db/independent-backup');
const { disposableDatabase } = require('./disposable-pg');
const { encryptResume, decryptResume } = require('../src/services/resumeStorage');
const { resume } = require('./pdf-fixtures');

const sha = data => createHash('sha256').update(data).digest('hex');

test('backup is opt-in and rejects mixed secrets', async t => {
  const base = { NODE_ENV: 'recovery', BACKUP_ENABLED: 'yes',
    BACKUP_DATABASE_URL: 'postgres://reader:fiction@ep-demo.c-2.ap-southeast-1.aws.neon.tech/demo',
    BACKUP_SOURCE_BUCKET: 'fictional-private', BACKUP_SOURCE_REGION: 'ap-southeast-1',
    BACKUP_SOURCE_ENDPOINT: 'https://br-fixture.storage.c-1.ap-southeast-1.aws.neon.tech',
    BACKUP_SOURCE_ACCESS_KEY_ID: 'fiction', BACKUP_SOURCE_SECRET_ACCESS_KEY: 'unused' };
  const dir = mkdtempSync(join(tmpdir(), 'private-plan-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const { BACKUP_DATABASE_URL, BACKUP_SOURCE_ACCESS_KEY_ID, BACKUP_SOURCE_SECRET_ACCESS_KEY, ...other } = base;
  const env = { ...other, CREDENTIALS_DIRECTORY: dir };
  const credentials = { BACKUP_DATABASE_URL, BACKUP_SOURCE_ACCESS_KEY_ID, BACKUP_SOURCE_SECRET_ACCESS_KEY };
  writeFileSync(join(dir, 'backup.json'), JSON.stringify(credentials));
  assert.equal(typeof (await operatorPlan(env)).get, 'function');
  await assert.rejects(operatorPlan({ ...env, BACKUP_DATABASE_URL }));
  writeFileSync(join(dir, 'backup.json'), JSON.stringify({ ...credentials, BACKUP_DIRECTORY: '/tmp' }));
  await assert.rejects(operatorPlan(env));
  for (const change of [{ BACKUP_ENABLED: '' }, { RESUME_KEY_BASE64: 'forbidden' },
    { DATABASE_URL: 'forbidden' }, { PGOPTIONS: 'forbidden' }, { NODE_ENV: 'production' },
    { BACKUP_DATABASE_URL: 'postgres://reader:fiction@localhost/demo' }]) {
    assert.throws(() => settings({ ...base, ...change }));
  }
});

test('independent encrypted generation restores a synthetic database and sealed PDF after source loss', async t => {
  const root = mkdtempSync(join(tmpdir(), 'private-drill-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  chmodSync(root, 0o700);
  const cert = join(root, 'public.crt'), privateKey = join(root, 'test.key');
  const cmd = (binary, args, input, extra = {}) => execFileSync(binary, args, {
    input, stdio: ['pipe', 'pipe', 'pipe'],
    env: { PATH: process.env.PATH, LD_LIBRARY_PATH: process.env.LD_LIBRARY_PATH, ...extra },
  });
  cmd('openssl', ['req', '-x509', '-newkey', 'rsa:3072', '-nodes', '-keyout', privateKey,
    '-out', cert, '-days', '1', '-subj', '/CN=Fictional-Drill']);
  const fingerprint = sha(new X509Certificate(readFileSync(cert)).raw);
  await disposableDatabase({
    seed: async (src, _dir, users) => ({ src, users }),
    async verify(_dir, { src, users }) {
      const db = { host: src.host, port: src.port, user: src.user, database: src.database,
        password: src.password, ssl: false };
      const password = randomBytes(32).toString('hex');
      await src.query(`
        CREATE ROLE hx_backup LOGIN PASSWORD '${password}';
        GRANT SELECT ON ALL TABLES IN SCHEMA public TO hx_backup;
        GRANT SELECT ON ALL SEQUENCES IN SCHEMA public TO hx_backup;`);
      await src.query('CREATE DATABASE hx_copy');
      const row = { id: randomUUID(), job_id: randomUUID(), seeker_id: users.candidate,
        resume_object_id: randomUUID() };
      const key = createSecretKey(randomBytes(32));
      const sealed = encryptResume(key, row, resume);
      const plan = { db: { ...db, user: 'hx_backup', password }, cert, fingerprint, target: root,
        get: async id => {
          assert.equal(id, row.resume_object_id);
          return sealed;
        } };
      await assert.rejects(generate({ ...plan, fingerprint: '0'.repeat(64) }));
      await assert.rejects(generate({ ...plan, db }));
      const empty = await generate(plan);
      assert.equal(empty.documents, 0);
      await src.query(`INSERT INTO jobs(id,recruiter_id,company,title,location,type,description,requirements)
        VALUES ($1,$2,'Example Studio','Designer','Pune','internship','Demo job','Design')`, [row.job_id, users.recruiter]);
      await src.query("UPDATE jobs SET review_status='approved', reviewed_by=$2, reviewed_at=now() WHERE id=$1",
        [row.job_id, users.reviewer]);
      await src.query('INSERT INTO resume_objects(id,application_id,byte_count) VALUES ($1,$2,$3)',
        [row.resume_object_id, row.id, sealed.length]);
      await src.query('INSERT INTO applications(id,job_id,seeker_id,resume_object_id,job_revision) VALUES ($1,$2,$3,$4,1)',
        Object.values(row));
      await assert.rejects(generate({ ...plan, get: async () => Buffer.alloc(0) }));
      const report = await generate(plan);
      assert.equal(report.documents, 1);
      assert.deepEqual(readdirSync(root).sort(), [empty.generation, report.generation, 'public.crt', 'test.key'].sort());
      await src.query('DELETE FROM applications');
      const file = name => readFileSync(join(root, report.generation, name + '.cms'));
      const openssl = data => cmd('openssl', ['cms', '-decrypt', '-inform', 'DER', '-binary',
        '-recip', cert, '-inkey', privateKey], data);
      const objects = file('objects'), database = file('database');
      assert.equal(objects.includes(row.id), false);
      assert.equal(database.includes('PGDMP'), false);
      assert.equal(sha(objects), report.objects_sha256);
      const [meta, item] = openssl(objects).toString().trim().split('\n').map(line => JSON.parse(line));
      assert.deepEqual(meta, { version: 1, database_sha256: sha(database), count: 1 });
      assert.equal(item.resume_object_id, row.resume_object_id);
      const altered = Buffer.from(objects);
      altered[altered.length - 24] ^= 1;
      assert.throws(() => openssl(altered));
      const dump = openssl(database);
      const copy = new Client({ ...db, database: 'hx_copy' });
      await copy.connect();
      try {
        await copy.query('DROP SCHEMA public'); // Empty database owned by this disposable cluster only.
        cmd('pg_restore', ['-w', '--exit-on-error', '--no-owner', '--no-privileges',
          '-h', db.host, '-p', String(db.port), '-U', db.user, '-d', 'hx_copy'], dump, { PGPASSWORD: db.password });
        const { rows } = await copy.query('SELECT id,job_id,seeker_id,resume_object_id FROM applications');
        assert.deepEqual(rows, [row]);
        const pdf = decryptResume(key, { ...rows[0], resume_pdf: Buffer.from(item.sealed, 'base64') });
        assert.ok(pdf.equals(resume));
      } finally {
        await copy.end();
      }
    },
  });
});
