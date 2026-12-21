const { createHash } = require('node:crypto');
const { closeSync, constants, fstatSync, openSync, readFileSync } = require('node:fs');
const { isAbsolute, join } = require('node:path');

// Keep these in sync with the offline snapshot. See PASSWORD_SCREENING.md.
const minimumLength = 15;
const normalizeForScreening = value => value.normalize('NFKC').trim().toLowerCase();
const digest = normalized => createHash('sha256').update(normalized, 'utf8').digest('hex');

function readList(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || !stat.size || stat.size > 4 * 1024 * 1024) throw new Error();
    const entries = readFileSync(fd, 'utf8').replace(/\r?\n$/, '').split(/\r?\n/);
    if (!entries.every(entry => /^[a-f0-9]{64}$/i.test(entry))) throw new Error();
    return entries.map(entry => entry.toLowerCase());
  } finally {
    closeSync(fd);
  }
}

// Load once, before serving requests. Never expose configured paths or entries
// in errors or query a remote service with any part of a user's password.
function loadPasswordScreening(supplement) {
  try {
    const blocked = new Set(readList(join(__dirname, 'password-blocklist.sha256')));
    if (supplement !== undefined) {
      if (!isAbsolute(supplement)) throw new Error();
      for (const entry of readList(supplement)) blocked.add(entry);
    }
    return normalized => blocked.has(digest(normalized));
  } catch {
    throw new Error('Check the bundled password blocklist and any configured PASSWORD_BLOCKLIST_FILE.');
  }
}

module.exports = { minimumLength, normalizeForScreening, digest, loadPasswordScreening };
