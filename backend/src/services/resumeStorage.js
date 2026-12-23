const { randomBytes, createCipheriv, createDecipheriv, createSecretKey } = require('node:crypto');

// Version 1: format byte, 96-bit random nonce, 128-bit tag, then ciphertext.
// The key is managed separately from PostgreSQL and from login credentials.
const VERSION = 1;
const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const HEADER = 1 + NONCE_BYTES + TAG_BYTES;
const MAX_RENDER_BYTES = 8 * 1024 * 1024;

function loadResumeKey(env = process.env) {
  const value = env.RESUME_ENCRYPTION_KEY || '';
  if (!/^[0-9a-f]{64}$/i.test(value) || /^([\da-f]{2})\1+$/i.test(value) ||
      value.toLowerCase() === env.JWT_SECRET?.toLowerCase()) {
    throw new Error('Set RESUME_ENCRYPTION_KEY to a separate, random 32-byte hex secret.');
  }
  return createSecretKey(Buffer.from(value, 'hex'));
}

// Detect ciphertext swapped between applicants, jobs or successive applications.
function context({ id, job_id, seeker_id }) {
  return Buffer.from(['hireonyx-resume', VERSION, id, job_id, seeker_id].join(':').toLowerCase());
}

function encryptResume(key, row, bytes) {
  if (!Buffer.isBuffer(bytes) || bytes.length > MAX_RENDER_BYTES || bytes.length === 0) {
    throw new Error('Invalid rendered PDF.');
  }
  const nonce = randomBytes(NONCE_BYTES);
  const cipher = createCipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(context(row));
  const encrypted = cipher.update(bytes);
  const end = cipher.final();
  return Buffer.concat([Buffer.from([VERSION]), nonce, cipher.getAuthTag(), encrypted, end]);
}

function decryptResume(key, row) {
  const data = row.resume_pdf;
  if (!Buffer.isBuffer(data) || data.length <= HEADER || data.length > MAX_RENDER_BYTES + HEADER ||
      data[0] !== VERSION) throw new Error('Invalid stored PDF.');
  const nonce = data.subarray(1, 1 + NONCE_BYTES);
  const open = createDecipheriv('aes-256-gcm', key, nonce, { authTagLength: TAG_BYTES });
  open.setAAD(context(row));
  open.setAuthTag(data.subarray(1 + NONCE_BYTES, HEADER));
  // Do not send any bytes until final() has authenticated the entire file.
  return Buffer.concat([open.update(data.subarray(HEADER)), open.final()]);
}

module.exports = { loadResumeKey, encryptResume, decryptResume };
