// Read-only release check. Run after provisioning the live reviewer and before
// opening registration. Never send mail, query the bucket or start a worker.
const { transport } = require('../services/mailer');
const { operatorMailbox } = require('../services/operations');
const { retentionPolicy } = require('../services/maintenance');

const reserved = /(?:@|\.)(?:resend\.dev|test|invalid|localhost|example|example\.(?:org|net|com))$/i;

function checkPublicSettings(env) {
  if (env.NODE_ENV !== 'production' || Object.keys(env).some(key =>
    key.startsWith('STAGING_') || key === 'VITE_STAGING_ACCESS')) {
    throw new Error('Remove all staging settings from the production service.');
  }
  if (env.REGISTRATION_REVIEWER_EMAIL !== undefined) {
    throw new Error('Remove the initial reviewer restriction before checking public registration.');
  }
  retentionPolicy(env);
  const sender = transport(env)?.from;
  if (!sender || reserved.test(sender)) throw new Error('Configure a production email sender.');
  if (env.OPERATIONS_ALERT_TO !== undefined && reserved.test(operatorMailbox(env))) {
    throw new Error('Configure a production alert mailbox.');
  }
}

async function checkPublicData(db) {
  const { authenticator } = require('../middleware/admin.middleware');
  const { isUuid } = require('../controllers/review.validation');
  const initial = require('../services/initialReviewer').initialReviewer();
  const reviewers = initial ? [initial.id] : Object.keys(JSON.parse(process.env.ADMIN_TOTP_SECRETS || '{}'))
    .filter(id => isUuid(id) && id === id.toLowerCase() && authenticator(id));
  // Only booleans leave PostgreSQL. Marker checks belong in this operator
  // command, never in startup checks that a job title could then interrupt.
  const { rows: [result] } = await db.query(`
    SELECT
      NOT EXISTS (SELECT FROM users
        WHERE password_hash ~ '^[$]2[aby][$](1[5-9]|2[0-9]|3[01])[$]') AS supported_cost,
      NOT EXISTS (SELECT FROM users WHERE lower(btrim(email)) LIKE '%.test'
                    OR password_hash='!invite-no-login')
      AND NOT EXISTS (SELECT FROM company_memberships WHERE company ILIKE '%(demo)%')
      AND NOT EXISTS (SELECT FROM jobs WHERE title ILIKE '%(demo)%' OR company ILIKE '%(demo)%') AS clean,
      NOT EXISTS (
        SELECT FROM reviewers r
          LEFT JOIN users u ON u.id=r.user_id LEFT JOIN profiles p ON p.id=r.user_id
          WHERE p.role IS DISTINCT FROM 'seeker' OR u.verified_email IS DISTINCT FROM u.email
             OR p.email IS DISTINCT FROM u.email OR u.disabled_at IS NOT NULL
      ) AS dedicated,
      EXISTS (
        SELECT FROM reviewers r JOIN users u ON r.user_id=u.id JOIN profiles p ON p.id=u.id
         WHERE u.id=ANY($1::uuid[]) AND u.email=u.verified_email AND p.email=u.email
           AND u.disabled_at IS NULL AND p.role='seeker'
           AND (NOT $2::boolean OR (
             EXISTS (SELECT FROM admin_access_events WHERE actor_id=u.id AND action='unlocked')
             AND EXISTS (SELECT FROM admin_sessions WHERE user_id=u.id AND last_counter >= 0)
           ))
           AND (u.password_hash ~ '^[$]2[aby][$](0[4-9]|1[0-4])[$][./A-Za-z0-9]{53}$'
               OR u.password_hash ~ '^[$]argon2id[$]v=19[$]m=19456,t=2,p=1[$][A-Za-z0-9+/]{21}[AQgw][$][A-Za-z0-9+/]{42}[AEIMQUYcgkosw048]$')
      ) AS reviewer`, [reviewers, Boolean(initial)]);
  if (result?.clean !== true) throw new Error('The target still contains staging or sample records.');
  if (result.supported_cost !== true) throw new Error('Review legacy bcrypt costs before enabling this release.');
  if (result.dedicated !== true) throw new Error('Check all reviewer grants for active, verified, dedicated accounts.');
  if (result.reviewer !== true) throw new Error('Verify an active reviewer with an independent authenticator.');
}

if (require.main === module) {
  (async () => {
    require('dotenv').config({ quiet: true });
    console.log('Checking production settings and sender.');
    checkPublicSettings(process.env);
    const { configureCheckEnvironment, waitForRuntime } = require('./check-hosting');
    configureCheckEnvironment(process.env);
    const app = require('../../server').createApp();
    const pool = require('./pool');
    try {
      console.log('Checking restricted access and database isolation.');
      await waitForRuntime(pool);
      console.log('Checking for staging records and a verified reviewer.');
      await checkPublicData(pool);
      console.log('Production preflight passed. Verify storage, delivery and reviewer sign-in separately.');
    } finally {
      await Promise.all([pool.end(), app.locals.closeServices()]);
    }
  })().catch(() => {
    console.error('Production preflight failed. Review the last check and LAUNCH.md before opening traffic.');
    process.exitCode = 1;
  });
}

module.exports = { checkPublicSettings, checkPublicData };
