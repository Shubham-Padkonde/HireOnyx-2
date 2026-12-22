import { readFileSync } from 'node:fs';

export function hostingPolicy() {
  return JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
}

function connectRule(policy) {
  const entry = policy.headers.find(item => item.source === '/(.*)')?.headers
    .find(rule => rule.key.toLowerCase() === 'content-security-policy');
  const rules = entry?.value.split(';').map(rule => rule.trim()).filter(rule => /^connect-src\b/i.test(rule));
  if (rules?.length !== 1 || !/^connect-src 'self' https:\/\/[^\s;]+$/.test(rules[0])) {
    throw new Error('Expected one explicit HTTPS API origin in connect-src.');
  }
  return { entry, rule: rules[0] };
}

// Local previews may talk to loopback. A hosted build must agree with the
// checked-in header, even when its environment variables come from a dashboard.
export function validateApi(policy, api, hosted) {
  const url = URL.canParse(api) && new URL(api);
  if (!url || ![url.origin, url.origin + '/'].includes(api)) {
    throw new Error('VITE_BACKEND_URL must be a single API origin.');
  }
  if (!hosted && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return;
  if (url.protocol !== 'https:' || connectRule(policy).rule !== "connect-src 'self' " + url.origin) {
    throw new Error('VITE_BACKEND_URL must match the HTTPS origin in the deployment connect-src policy.');
  }
}

// Inspect the emitted files, including the lazy admin chunk, after Vite
// removes the staging-only branches. Never log a matching bundle fragment.
export function checkPublicBundle(bundle) {
  const stagingOnly = /\b(?:demo|staging|fictional|testers?)\b|test inbox|invited account|hireonyx\.test|\/api\/admin\/enrollment|set up password|send setup code/i;
  for (const file of Object.values(bundle)) {
    if (file.type !== 'chunk' && !/\.html$/i.test(file.fileName)) continue;
    const text = file.type === 'chunk' ? file.code : Buffer.from(file.source).toString();
    if (stagingOnly.test(text)) throw new Error('Staging-only content detected in the public build: ' + file.fileName);
  }
}

// Only the dedicated upload script creates a different policy. Never edit
// vercel.json or trust a staging flag supplied to a normal hosted build.
export function stagingPolicy(api) {
  if (!/^https:\/\/[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.onrender\.com$/.test(api ?? '')) {
    throw new Error('Set VITE_BACKEND_URL to the exact staging Render HTTPS origin.');
  }
  const { headers, rewrites } = hostingPolicy();
  const { entry, rule } = connectRule({ headers });
  entry.value = entry.value.replace(rule, "connect-src 'self' " + api);
  headers.find(item => item.source === '/(.*)').headers.push({ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' });
  return { policy: { headers, rewrites }, csp: entry.value };
}
