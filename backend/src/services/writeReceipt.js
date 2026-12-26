const { createHmac } = require('node:crypto');
const pool = require('../db/pool');
const { isUuid, failure } = require('../controllers/review.validation');

// Older tabs without a key still have the existing uniqueness and revision
// guards. Never persist a raw key, file, letter or a cached response.
function writeReceipt(req, scope, fields, pdf) {
  const value = req.headers?.['idempotency-key'];
  if (value === undefined) return null;
  if (!isUuid(value)) throw Object.assign(new Error('Invalid idempotency key.'), { status: 400 });
  const mac = purpose => createHmac('sha256', process.env.JWT_SECRET)
    .update(JSON.stringify(['write:v1', purpose, scope, req.user.id, value.toLowerCase()]));
  const fingerprint = mac('body').update(JSON.stringify(fields));
  if (pdf) fingerprint.update(pdf);
  return { key: mac('key').digest(), fingerprint: fingerprint.digest() };
}

// Keep the row and its deduplication record atomic. A concurrent loser
// rolls back all effects including notification triggers and object links.
function insertOnce(sql, values, receipt) {
  if (!receipt) return pool.query(sql, values);
  return pool.query(`WITH created AS (${sql}), recorded AS (
    INSERT INTO write_receipts (request_key, fingerprint, result_id)
    SELECT $${values.length + 1}, $${values.length + 2}, id FROM created
  ) SELECT * FROM created`, [...values, receipt.key, receipt.fingerprint]);
}

// Re-authorize against the live row on replay. A withdrawn submission
// has a tombstone for the deduplication window, never a readable cached copy.
async function replay(receipt, req, res, lookup, name) {
  if (!receipt) return false;
  const { rows: [record] } = await pool.query(
    'SELECT result_id, fingerprint=$2 AS matches FROM write_receipts WHERE request_key=$1',
    [receipt.key, receipt.fingerprint]);
  if (!record) return false;
  const row = record.matches && (await pool.query(lookup, [record.result_id, req.user.id])).rows[0];
  if (!row) failure(res, 409, 'This submission key has already been used. Check your dashboard.');
  else res.set('Idempotency-Replayed', 'true').json({ success: true, [name]: row });
  return true;
}

module.exports = { writeReceipt, insertOnce, replay };
