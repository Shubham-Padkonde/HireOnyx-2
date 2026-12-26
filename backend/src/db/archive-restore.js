// One frozen PostgreSQL inventory per generation. This operator tool can write
// only to a new archive bucket. Verification never has access to the source.
const { createHash } = require('node:crypto');
const { Client } = require('pg');
const { isUuid } = require('../controllers/review.validation');
const { createResumeBucket } = require('../services/resumeBucket');
const { decryptResume } = require('../services/resumeStorage');
const { recoveredKey } = require('./check-restore');

const fail = () => new Error('Archive incomplete.');
const generation = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const storageFields = ['ENDPOINT', 'REGION', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY'];

function bounded(value, max) {
  if (!/^[1-9]\d{0,8}$/.test(value) || Number(value) > max) throw fail();
  return Number(value);
}

function storage(env, role, name) {
  const settings = { RESUME_PROVIDER: 'neon', RESUME_BUCKET: name };
  for (const field of storageFields) settings['RESUME_' + field] = env['ARCHIVE_' + role + '_' + field];
  const bucket = createResumeBucket(settings);
  // Do not pass the adapter's deletion capability to either phase.
  return {
    branch: new URL(settings.RESUME_ENDPOINT).hostname.split('.')[0],
    get: bucket.get,
    ...(role === 'WRITER' ? { put: bucket.put } : {}),
  };
}

function settings(mode, env) {
  const copy = mode === 'copy';
  const roles = copy ? ['SOURCE', 'WRITER'] : ['READER'];
  const allowed = new Set(['ID', 'DATABASE_URL', 'COUNT', 'BYTES',
    ...(copy ? ['SOURCE_BUCKET'] : ['RECEIPT', 'RECOVERED_KEY_BASE64']),
    ...roles.flatMap(role => storageFields.map(field => role + '_' + field)),
  ].map(name => 'ARCHIVE_' + name));
  const forbidden = /^(?:RESUME_|DRILL_|STAGING_|AWS_|PG[A-Z]|DATABASE_URL$|ADMIN_|INITIAL_REVIEWER_|JWT_SECRET$|RESEND_|SMTP_|OPENROUTER_)/;
  if ((!copy && mode !== 'verify') || env.NODE_ENV !== 'recovery' || env.NODE_TLS_REJECT_UNAUTHORIZED === '0' ||
      !generation.test(env.ARCHIVE_ID) || Object.keys(env).some(name => forbidden.test(name) ||
        (name.startsWith('ARCHIVE_') && !allowed.has(name)))) throw fail();

  const count = bounded(env.ARCHIVE_COUNT, 200);
  const size = bounded(env.ARCHIVE_BYTES, 128 * 1024 * 1024);
  const name = 'hireonyx-archive-' + env.ARCHIVE_ID;
  const archive = storage(env, copy ? 'WRITER' : 'READER', name);
  const common = { archive, name, count, size };
  if (!copy) {
    if (!/^[a-f0-9]{64}$/.test(env.ARCHIVE_RECEIPT)) throw fail();
    const key = recoveredKey({ RESUME_KEY_BASE64: env.ARCHIVE_RECOVERED_KEY_BASE64 });
    return { ...common, key, receipt: env.ARCHIVE_RECEIPT };
  }
  const source = storage(env, 'SOURCE', env.ARCHIVE_SOURCE_BUCKET);
  if (source.branch === archive.branch || /^hireonyx-(?:drill|archive)-/.test(env.ARCHIVE_SOURCE_BUCKET) ||
      env.ARCHIVE_SOURCE_ACCESS_KEY_ID === env.ARCHIVE_WRITER_ACCESS_KEY_ID ||
      env.ARCHIVE_SOURCE_SECRET_ACCESS_KEY === env.ARCHIVE_WRITER_SECRET_ACCESS_KEY) throw fail();
  return { ...common, source };
}

// Reject the normal API role, owners and readers with access to user content.
// Even the database connection must be read-only, independent of the grants.
async function requireReader(db) {
  const { rows: [role] } = await db.query(`
    SELECT current_setting('transaction_read_only')='on'
      AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)
      AND NOT has_schema_privilege(current_user,'public','CREATE')
      AND NOT has_any_column_privilege(current_user,'public.users','SELECT')
      AND NOT has_any_column_privilege(current_user,'public.profiles','SELECT')
      AND NOT EXISTS (SELECT FROM (VALUES ('cover_letter'),('resume_text'),('resume_pdf')) f(col)
        WHERE has_column_privilege(current_user,'public.applications',f.col,'SELECT'))
      AND NOT EXISTS (SELECT FROM (VALUES ('public.applications'),('public.resume_objects')) t(name)
        WHERE has_any_column_privilege(current_user,t.name,'INSERT,UPDATE')
           OR has_table_privilege(current_user,t.name,'DELETE,TRUNCATE')) AS allowed
      FROM pg_roles WHERE rolname=current_user`);
  if (role?.allowed !== true) throw fail();
}

async function inventory(db, { count, size }) {
  const { rows } = await db.query(`
    SELECT a.id,a.job_id,a.seeker_id,a.resume_object_id,o.byte_count
      FROM public.applications a
      FULL JOIN (SELECT id,application_id,byte_count FROM public.resume_objects WHERE phase='live') o
        ON a.id=o.application_id AND a.resume_object_id=o.id
     ORDER BY a.id LIMIT $1`, [count + 1]);
  if (rows.length !== count ||
      rows.some(row => ![row.id, row.job_id, row.seeker_id, row.resume_object_id].every(isUuid) ||
        !Number.isInteger(row.byte_count) || row.byte_count < 30 || row.byte_count > 8 * 1024 * 1024 + 29) ||
      new Set(rows.map(row => row.resume_object_id)).size !== count ||
      rows.reduce((total, row) => total + row.byte_count, 0) !== size) throw fail();
  return rows;
}

async function archivedBytes(row, { source, archive, key }) {
  const id = row.resume_object_id;
  if (source) {
    const encrypted = await source.get(id);
    if (encrypted.length !== row.byte_count) throw fail();
    await archive.put(id, encrypted); // Existing adapter requires If-None-Match: *.
    const readback = await archive.get(id);
    if (!readback.equals(encrypted)) throw fail();
    return readback;
  }
  const encrypted = await archive.get(id);
  if (encrypted.length !== row.byte_count) throw fail();
  const pdf = decryptResume(key, { ...row, resume_pdf: encrypted });
  try {
    if (!pdf.subarray(0, 5).equals(Buffer.from('%PDF-'))) throw fail();
  } finally {
    pdf.fill(0);
  }
  return encrypted;
}

async function transfer(db, plan) {
  await requireReader(db);
  const rows = await inventory(db, plan);
  // The receipt pins the archive location, the complete ordered inventory
  // and every encrypted byte. Retain it independently of the archive.
  const receipt = createHash('sha256');
  receipt.update(JSON.stringify(['hireonyx-v1', plan.name, plan.archive.branch, rows]));
  for (const row of rows) receipt.update(await archivedBytes(row, plan));
  if (JSON.stringify(await inventory(db, plan)) !== JSON.stringify(rows)) throw fail();
  const digest = receipt.digest('hex');
  if (plan.source) return { phase: 'copy', copied: rows.length, bytes: plan.size, receipt: digest };
  if (digest !== plan.receipt) throw fail();
  return { phase: 'verify', verified: rows.length, bytes: plan.size };
}

async function runArchive(mode, env) {
  const plan = settings(mode, env);
  const { connectionOptions } = require('./pool');
  const options = connectionOptions(env.ARCHIVE_DATABASE_URL);
  if (!/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(options.host) ||
      !options.database || !options.user || !options.password || options.port !== 5432) throw fail();
  const db = new Client({ ...options, options: '-c default_transaction_read_only=on -c search_path=pg_catalog,public' });
  // Avoid the pg client's default unhandled idle connection diagnostics.
  let interrupted = false;
  db.on('error', () => { interrupted = true; });
  try {
    await db.connect();
    const report = await transfer(db, plan);
    if (interrupted) throw fail();
    return report;
  } finally {
    await db.end();
  }
}

if (require.main === module) {
  runArchive(process.argv.length === 3 ? process.argv[2] : null, process.env)
    .then(result => console.log(JSON.stringify(result)))
    .catch(() => {
      console.error('Archive incomplete. Check private settings, inventory and recovery materials.');
      process.exitCode = 1;
    });
}

module.exports = { settings, transfer, runArchive, inventory };
