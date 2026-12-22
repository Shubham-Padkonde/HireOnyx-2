// Run from an isolated operator session. Neither phase starts an application
// server, reads the database, accepts a file path or deletes any objects.
const { createResumeBucket } = require('../services/resumeBucket');
const { encryptResume, decryptResume } = require('../services/resumeStorage');
const { recoveredKey } = require('./check-restore');
const { pdf } = require('../../test/pdf-fixtures');

const invalid = () => new Error('Storage drill incomplete.');
const runId = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function settings(env, role) {
  const prefix = 'DRILL_' + role + '_';
  return {
    RESUME_PROVIDER: 'neon',
    RESUME_BUCKET: role === 'SOURCE' ? 'hireonyx-drill-source' : 'hireonyx-drill-backup',
    RESUME_ENDPOINT: env[prefix + 'ENDPOINT'],
    RESUME_REGION: env[prefix + 'REGION'],
    RESUME_ACCESS_KEY_ID: env[prefix + 'ACCESS_KEY_ID'],
    RESUME_SECRET_ACCESS_KEY: env[prefix + 'SECRET_ACCESS_KEY'],
  };
}

async function drill(mode, env) {
  const copy = mode === 'copy';
  const forbidden = copy ? /^DRILL_RECOVERED_/ : /^DRILL_(?:SOURCE_|BACKUP_|KEY_)/;
  if ((!copy && mode !== 'verify') || env.NODE_ENV !== 'recovery' || !runId.test(env.DRILL_ID) ||
      Object.keys(env).some(name => forbidden.test(name) ||
        /^(?:RESUME_|STAGING_|AWS_|DATABASE_URL$|ADMIN_DATABASE_URL$|JWT_SECRET$)/.test(name))) throw invalid();

  const id = env.DRILL_ID;
  const key = recoveredKey({ RESUME_KEY_BASE64: copy ? env.DRILL_KEY_BASE64 : env.DRILL_RECOVERED_KEY_BASE64 });
  const target = settings(env, copy ? 'BACKUP' : 'RECOVERED');
  const backup = createResumeBucket(target);
  // These synthetic context labels can never be IDs from a live application.
  const row = { id, job_id: 'hireonyx-storage-drill', seeker_id: 'fictional' };
  const sample = pdf(['Synthetic storage recovery drill', id], 1, 12);
  if (copy) {
    const origin = settings(env, 'SOURCE');
    const source = createResumeBucket(origin);
    // Both endpoints have passed the storage adapter's HTTPS and region checks.
    const branch = config => new URL(config.RESUME_ENDPOINT).hostname.split('.')[0];
    if (branch(origin) === branch(target) || origin.RESUME_ACCESS_KEY_ID === target.RESUME_ACCESS_KEY_ID ||
        origin.RESUME_SECRET_ACCESS_KEY === target.RESUME_SECRET_ACCESS_KEY) throw invalid();
    const sealed = encryptResume(key, row, sample);
    await source.put(id, sealed);
    const stored = await source.get(id);
    // Never forward a different object, even if another writer changed it.
    if (!stored.equals(sealed)) throw invalid();
    await backup.put(id, stored);
  }
  const bytes = await backup.get(id);
  const restored = decryptResume(key, { ...row, resume_pdf: bytes });
  if (!restored.equals(sample)) throw invalid();
  return { phase: mode, verified: 1 };
}

if (require.main === module) {
  drill(process.argv.length === 3 ? process.argv[2] : null, process.env)
    .then(result => console.log(JSON.stringify(result)))
    .catch(() => {
      console.error('Storage drill incomplete. Check isolated settings, access and recovery materials.');
      process.exitCode = 1;
    });
}

module.exports = { drill };
