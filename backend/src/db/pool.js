const { Pool } = require('pg');

function connectionOptions(value) {
  let url;
  try {
    url = new URL(value);
  } catch {
    // Node's URL error includes the input, which could expose credentials.
    throw new Error('Expected a PostgreSQL URL.');
  }
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname) {
    throw new Error('Expected a PostgreSQL URL.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (/^.+-pooler\..*\.neon\.tech$/.test(url.hostname)) {
    throw new Error('Use the direct Neon endpoint for the API connection pool.');
  }
  // Pass explicit fields. pg otherwise lets URL parameters override TLS settings.
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: Number(url.port || 5432),
    database: decodeURIComponent(url.pathname.slice(1)),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: local ? false : { rejectUnauthorized: true },
    enableChannelBinding: !local,
    connectionTimeoutMillis: 10000,
    idleTimeoutMillis: 10000,
    statement_timeout: 10000,
    idle_in_transaction_session_timeout: 15000,
    max: 4,
  };
}

const pool = new Pool(process.env.DATABASE_URL ? connectionOptions(process.env.DATABASE_URL) : {});
pool.on('error', () => console.error('Database connection lost.'));
module.exports = pool;
module.exports.connectionOptions = connectionOptions;
