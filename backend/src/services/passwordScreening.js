const { hash } = require('node:crypto');
const { closeSync, constants, fstatSync, openSync, readFileSync } = require('node:fs');
const { isAbsolute, join } = require('node:path');

// Keep these in sync with the offline snapshot. See PASSWORD_SCREENING.md.
const minimumLength = 15;
const normalizeForScreening = value => value.normalize('NFKC').trim().toLowerCase();

function readList(file) {
  const fd = openSync(file, constants.O_RDONLY | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || !stat.size || stat.size > 4 * 1024 * 1024) throw new Error();
    const entries = readFileSync(fd, 'utf8').replace(/\r?\n$/, '').split(/\r?\n/);
    if (!entries.every(entry => /^[a-f0-9]{64}$/i.test(entry))) throw new Error();
    return entries.map(entry => Buffer.from(entry, 'hex'));
  } finally {
    closeSync(fd);
  }
}

// Load once, before serving requests. Never expose configured paths or entries
// in errors or query a remote service with any part of a user's password.
function loadPasswordScreening(supplement) {
  try {
    const blocked = readList(join(__dirname, 'password-blocklist.sha256'));
    if (supplement !== undefined) {
      if (!isAbsolute(supplement)) throw new Error();
      for (const entry of readList(supplement)) blocked.push(entry);
    }
    blocked.sort(Buffer.compare);
    return normalized => {
      // The published blocklist uses SHA-256 identifiers. Match in memory
      // without producing a reusable hex string or exporting a hash function.
      // The account store separately uses Argon2id on the original bytes.
      const key = hash('sha256', normalized, 'buffer');
      try {
        let low = 0, high = blocked.length;
        while (low < high) {
          const mid = Math.floor((low + high) / 2);
          const order = key.compare(blocked[mid]);
          if (!order) return true;
          if (order < 0) high = mid;
          else low = mid + 1;
        }
        return false;
      } finally {
        key.fill(0);
      }
    };
  } catch {
    throw new Error('Check the bundled password blocklist and any configured PASSWORD_BLOCKLIST_FILE.');
  }
}

module.exports = { minimumLength, normalizeForScreening, loadPasswordScreening };
