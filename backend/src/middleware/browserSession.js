const { createHash } = require('node:crypto');

const header = 'X-HireOnyx-Session';
const prefix = '__Host-hx-';
const browserRoutes = /^\/api\/auth\/(?:login|signup|resume|logout|password)\/?$/i;
const maxCookies = 8;

// The API's CORS layer checks Origin against the configured allowlist. Unlike
// bearer-only API clients, a browser requesting a cookie MUST supply Origin.
// Never accept the tab selector in a URL, form post or cookie.
function browserSession(req, res, next) {
  const handle = req.get(header);
  if (handle === undefined) return next();
  const origin = req.get('origin');
  if (!origin) return res.status(403).json({ success: false, error: 'Origin required.' });
  if (!/^[a-f0-9]{64}$/.test(handle)) {
    return res.status(400).json({ success: false, error: 'Invalid browser session.' });
  }

  // One slot per tab. Bind the signature to this origin and selector too,
  // so copying a cookie into another slot cannot change the signed-in user.
  const slot = createHash('sha256').update(origin + '\n' + handle).digest('hex');
  const name = prefix + slot;
  const cookies = (req.get('cookie') || '').split(';').map(s => s.trim()).filter(s => s.startsWith(prefix));
  const matches = cookies.filter(s => s.startsWith(name + '='));
  const partitioned = process.env.STAGING_TEST_USERS !== undefined;
  const options = { secure: true, httpOnly: true, path: '/', sameSite: partitioned ? 'none' : 'strict', partitioned };
  req.browserSession = {
    audience: 'hireonyx-resume-' + slot,
    value: matches.length === 1 ? matches[0].slice(name.length + 1) : null,
    write(value, lifetime) {
      // Abandoned tabs must not grow the Cookie header indefinitely. Keep
      // existing tabs independent and fall back to a memory-only new login.
      if (!matches.length && cookies.length >= maxCookies) return false;
      res.cookie(name, value, { ...options, maxAge: lifetime * 1000 });
      return true;
    },
    clear() { res.clearCookie(name, options); },
  };
  return next();
}

module.exports = { browserSession, browserRoutes, header };
