const { Pool } = require('pg');

function connectionOptions(value) {
  const url = new URL(value);
  if (!['postgresql:', 'postgres:'].includes(url.protocol) || !url.hostname) {
    throw new Error('Expected a PostgreSQL URL.');
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  // Pass explicit fields. pg otherwise lets URL parameters override TLS settings.
  return {
    host: url.hostname.replace(/^\[|\]$/g, ''),
    port: Number(url.port || 5432),
    database: decodeURIComponent(url.pathname.slice(1)),
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: local ? false : { rejectUnauthorized: true },
    connectionTimeoutMillis: 5000,
    statement_timeout: 10000,
    idle_in_transaction_session_timeout: 15000,
    max: 10,
  };
}

const pool = new Pool(process.env.DATABASE_URL ? connectionOptions(process.env.DATABASE_URL) : {});
pool.on('error', () => console.error('Database connection lost.'));
module.exports = pool;
module.exports.connectionOptions = connectionOptions;
