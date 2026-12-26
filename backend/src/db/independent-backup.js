// Operator tool only. No .env, API credentials, restore keys or upload clients.
const { spawn } = require('node:child_process');
const { createHash, randomUUID, X509Certificate } = require('node:crypto');
const fs = require('node:fs/promises');
const { createReadStream, createWriteStream } = require('node:fs');
const { join, isAbsolute } = require('node:path');
const { pipeline } = require('node:stream/promises');
const { Client } = require('pg');
const { inventory } = require('./archive-restore');
const { createResumeBucket } = require('../services/resumeBucket');

const fail = () => new Error('Backup incomplete.');
const MiB = 1024 * 1024;

function settings(env) {
  if (env.NODE_ENV !== 'recovery' || env.BACKUP_ENABLED !== 'yes' ||
      env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
      Object.keys(env).some(k => /^(?:RESUME_|ARCHIVE_|ADMIN_|PG[A-Z]|AWS_|DATABASE_URL$|JWT_|SMTP_|RESEND_|STAGING_)/.test(k))) throw fail();
  const { connectionOptions } = require('./pool');
  const db = connectionOptions(env.BACKUP_DATABASE_URL);
  if (!/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(db.host) || db.port !== 5432 ||
      !/^[a-zA-Z0-9_-]+$/.test(db.database) || !db.user || !db.password || !db.ssl) throw fail();
  const bucket = createResumeBucket({
    RESUME_PROVIDER: 'neon', RESUME_BUCKET: env.BACKUP_SOURCE_BUCKET,
    RESUME_ENDPOINT: env.BACKUP_SOURCE_ENDPOINT, RESUME_REGION: env.BACKUP_SOURCE_REGION,
    RESUME_ACCESS_KEY_ID: env.BACKUP_SOURCE_ACCESS_KEY_ID,
    RESUME_SECRET_ACCESS_KEY: env.BACKUP_SOURCE_SECRET_ACCESS_KEY,
  });
  return { db, get: bucket.get, target: env.BACKUP_DIRECTORY,
    cert: env.BACKUP_CERT, fingerprint: env.BACKUP_CERT_SHA256 };
}

function child(binary, args, env = {}) {
  // Never pass bucket credentials to subprocesses or a database password to OpenSSL.
  const proc = spawn(binary, args, { stdio: ['pipe', 'pipe', 'ignore'],
    env: { PATH: process.env.PATH, ...env } });
  const done = new Promise((resolve, reject) => {
    proc.on('error', reject);
    proc.on('close', code => code === 0 ? resolve() : reject(fail()));
  });
  return { proc, done };
}

async function seal(input, cert, file, max) {
  const { proc, done } = child('openssl', ['cms', '-encrypt', '-binary', '-stream', '-outform', 'DER',
    '-aes-256-gcm', '-recip', cert, '-keyopt', 'rsa_padding_mode:oaep', '-keyopt', 'rsa_oaep_md:sha256']);
  const digest = createHash('sha256');
  let bytes = 0;
  const tasks = [done, pipeline(input, proc.stdin), pipeline(proc.stdout, async function* (chunks) {
    for await (const chunk of chunks) {
      bytes += chunk.length;
      if (bytes > max) throw fail();
      digest.update(chunk);
      yield chunk;
    }
  }, createWriteStream(file, { flags: 'wx', mode: 0o600, flush: true }))];
  try {
    await Promise.all(tasks);
    const readback = createHash('sha256');
    for await (const chunk of createReadStream(file)) readback.update(chunk);
    const hash = digest.digest('hex');
    if (!bytes || hash !== readback.digest('hex')) throw fail();
    return hash;
  } catch {
    proc.kill();
    await Promise.allSettled(tasks);
    throw fail();
  }
}

async function snapshot(db, options, cert, file) {
  await db.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
  const { rows: [role] } = await db.query(`
    SELECT NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      AND NOT has_schema_privilege(current_user,'public','CREATE')
      AND NOT EXISTS (SELECT FROM pg_roles r WHERE r.rolname='neon_superuser'
                        AND pg_has_role(current_user, r.oid, 'MEMBER'))
      AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind IN ('r','p') AND
          (NOT has_table_privilege(current_user,c.oid,'SELECT')
            OR has_any_column_privilege(current_user,c.oid,'INSERT,UPDATE')
            OR has_table_privilege(current_user,c.oid,'DELETE,TRUNCATE'))) AS allowed
      FROM pg_roles WHERE rolname=current_user`);
  if (!role?.allowed) throw fail();
  const { rows: [summary] } = await db.query(`
    SELECT count(*)::int AS count, coalesce(sum(byte_count),0)::int AS size
      FROM public.resume_objects WHERE phase='live'`);
  if (summary.count > 200 || summary.size > 128 * MiB) throw fail();
  const rows = await inventory(db, summary);
  const { rows: [{ id }] } = await db.query('SELECT pg_export_snapshot() AS id');
  const { proc, done } = child('pg_dump', ['-w', '-Fc', '--schema=public', '--snapshot=' + id], {
    PGHOST: options.host, PGDATABASE: options.database, PGPORT: String(options.port),
    PGUSER: options.user, PGPASSWORD: options.password, PGCONNECT_TIMEOUT: '10',
    PGOPTIONS: '-c default_transaction_read_only=on -c statement_timeout=120000',
    ...(options.ssl ? { PGSSLMODE: 'verify-full', PGSSLROOTCERT: '/etc/ssl/certs/ca-certificates.crt' }
      : { PGSSLMODE: 'disable' }),
  });
  proc.stdin.end();
  const sealed = seal(proc.stdout, cert, file, 256 * MiB);
  try {
    const [hash] = await Promise.all([sealed, done]);
    await db.query('COMMIT');
    return { hash, rows };
  } catch {
    proc.kill();
    await Promise.allSettled([sealed, done]);
    throw fail();
  }
}

async function* objects({ hash, rows }, get) {
  yield JSON.stringify({ version: 1, database_sha256: hash, count: rows.length }) + '\n';
  for (const row of rows) {
    const data = await get(row.resume_object_id);
    if (data.length !== row.byte_count || data[0] !== 1) throw fail();
    yield JSON.stringify({ ...row, sealed: data.toString('base64') }) + '\n';
  }
}

async function generate({ db, get, cert, fingerprint, target }) {
  if (!isAbsolute(target) || !isAbsolute(cert) || !/^[a-f0-9]{64}$/.test(fingerprint)) throw fail();
  const dir = await fs.lstat(target);
  if (!dir.isDirectory() || dir.uid !== process.getuid() || (dir.mode & 0o077)) throw fail();
  const certificate = new X509Certificate(await fs.readFile(cert));
  if (certificate.fingerprint256.replaceAll(':', '').toLowerCase() !== fingerprint ||
      certificate.publicKey.asymmetricKeyType !== 'rsa' ||
      certificate.publicKey.asymmetricKeyDetails.modulusLength < 3072 ||
      certificate.validFromDate > new Date() || certificate.validToDate <= new Date()) throw fail();
  const name = new Date().toISOString().replaceAll(':', '-') + '-' + randomUUID();
  const partial = join(target, '.' + name + '.partial');
  await fs.mkdir(partial, { mode: 0o700 });
  try {
    // Freeze the verified public certificate for both streams. No private key is loaded.
    const recipient = join(partial, 'recipient.pem');
    await fs.writeFile(recipient, certificate.toString(), { flag: 'wx', mode: 0o600 });
    const client = new Client({ ...db, idle_in_transaction_session_timeout: 180000,
      options: '-c default_transaction_read_only=on -c search_path=pg_catalog,public' });
    let closed = false, result;
    client.on('error', () => { closed = true; });
    try {
      await client.connect();
      result = await snapshot(client, db, recipient, join(partial, 'database.cms'));
      if (closed) throw fail();
    } finally {
      await client.end();
    }
    const hash = await seal(objects(result, get), recipient, join(partial, 'objects.cms'), 180 * MiB);
    await fs.unlink(recipient);
    await fs.rename(partial, join(target, name));
    return { generation: name, objects_sha256: hash, documents: result.rows.length };
  } catch {
    await fs.rm(partial, { recursive: true, force: true });
    throw fail();
  }
}

async function operatorPlan(env) {
  if (env.BACKUP_ENABLED !== 'yes' || !env.CREDENTIALS_DIRECTORY) throw fail();
  const data = JSON.parse(await fs.readFile(join(env.CREDENTIALS_DIRECTORY, 'backup.json'), 'utf8'));
  const fields = ['BACKUP_DATABASE_URL', 'BACKUP_SOURCE_ACCESS_KEY_ID', 'BACKUP_SOURCE_SECRET_ACCESS_KEY'];
  if (Object.keys(data).length !== fields.length || fields.some(k => typeof data[k] !== 'string' || k in env)) {
    throw fail();
  }
  return settings({ ...env, ...data });
}

if (require.main === module) {
  process.umask(0o077);
  operatorPlan(process.env).then(generate)
    .then(report => console.log(JSON.stringify(report)))
    .catch(() => {
      console.error('Independent backup incomplete. Inspect private settings and storage.');
      process.exitCode = 1;
    });
}
module.exports = { settings, generate, operatorPlan };
