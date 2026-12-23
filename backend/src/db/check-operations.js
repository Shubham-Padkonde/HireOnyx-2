// Operator CLI only. No public endpoint, background timer or startup hook.
async function main(args) {
  require('dotenv').config({ quiet: true });
  const { checkOperations } = require('../services/operations');
  if (!process.env.DATABASE_URL || process.env.ADMIN_DATABASE_URL ||
      (args.length && (args.length !== 1 || args[0] !== '--notify'))) throw new Error();
  const pool = require('./pool');
  try {
    const report = await checkOperations(pool, { notify: args.length === 1 });
    console.log(JSON.stringify(report));
    process.exitCode = report.notification === 'failed' ? 2 : report.alerts.length ? 1 : 0;
  } finally {
    await pool.end();
  }
}

main(process.argv.slice(2)).catch(() => {
  console.error('Operations check unavailable. Verify the command, restricted database access and alert settings.');
  process.exitCode = 2;
});
