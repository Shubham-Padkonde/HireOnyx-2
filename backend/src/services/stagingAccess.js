const { transport } = require('./mailer');

// The invited demo can contain older accounts. A matching email or an old
// login alone is not an invitation. Reuse the mailer's exact alias mapping.
function invitation(email) {
  const mail = transport(process.env);
  const alias = mail?.testUsers?.find(user => user.email === email);
  if (alias) return { id: alias.id, role: alias.role === 'candidate' ? 'seeker' : 'recruiter' };
  if (mail?.testUsers && email === mail.stagingTo && process.env.STAGING_ADMIN_ID) {
    // Admin access still requires a live reviewer grant and authenticator.
    return { id: process.env.STAGING_ADMIN_ID, role: 'seeker' };
  }
  return null;
}

function allowsSession(user) {
  if (process.env.STAGING_TEST_USERS === undefined) return true;
  const expected = invitation(user.email);
  return !!expected && user.id === expected.id && user.role === expected.role;
}

// Restrict lookup before touching login counters or reserving/consuming a
// reset challenge. A non-invited address matches no row, just like a missing
// account. Only constant SQL fragments are interpolated by the callers.
function accountLookup(email) {
  if (process.env.STAGING_TEST_USERS === undefined) {
    return { condition: 'lower(btrim(email)) = $1', values: [email] };
  }
  const expected = invitation(email);
  return {
    condition: `email = $1 AND id = $2
      AND EXISTS (SELECT FROM profiles p WHERE p.id = users.id AND p.role = $3)`,
    values: [email, expected?.id ?? null, expected?.role ?? null],
    role: expected?.role,
  };
}

module.exports = { accountLookup, allowsSession };
