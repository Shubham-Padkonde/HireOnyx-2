import { readFileSync } from 'node:fs';

export function hostingPolicy() {
  return JSON.parse(readFileSync(new URL('../vercel.json', import.meta.url), 'utf8'));
}

const self = "connect-src 'self'";
const stagingOrigin = /^https:\/\/[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.onrender\.com$/;
const retired = 'hireonyx-backend-production.up.railway.app';

function connectRule(policy) {
  const entries = policy.headers.filter(item => item.source === '/(.*)')
    .flatMap(item => item.headers.filter(rule => rule.key.toLowerCase() === 'content-security-policy'));
  const rules = entries[0]?.value.split(';').map(rule => rule.trim()).filter(rule => /^connect-src\b/i.test(rule));
  if (entries.length !== 1 || rules.length !== 1 || !/^connect-src 'self'(?: https:\/\/[^\s;]+)?$/.test(rules[0])) {
    throw new Error('Expected one connect-src rule with self and at most one HTTPS API origin.');
  }
  return { entry: entries[0], rule: rules[0] };
}

function publicHost(host) {
  // The operator still needs to verify control and service identity before pinning.
  return host !== retired && host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(host) &&
    !/\b(?:staging|stage|demo|sandbox|preview|invited|test|fictional|localhost|local|invalid)\b/.test(host);
}

// The dedicated staging build supplies its own policy. Never infer the mode
// from an environment flag, the API hostname or a checked-in header.
export function validateApi(policy, api, hosted, staging = false) {
  const url = URL.canParse(api) && new URL(api);
  if (!url || ![url.origin, url.origin + '/'].includes(api)) {
    throw new Error('VITE_BACKEND_URL must be a single API origin.');
  }
  if (!hosted && !staging && url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) return;
  if (url.protocol !== 'https:' || (staging ? !stagingOrigin.test(api) : !publicHost(url.hostname))) {
    throw new Error('VITE_BACKEND_URL is not an allowed HTTPS API origin for this connect-src policy.');
  }
  const { rule } = connectRule(policy);
  if (rule === self) throw new Error('No public API pinned in connect-src. Confirm the origin and run npm run pin:api.');
  if (rule !== self + ' ' + url.origin) {
    throw new Error('VITE_BACKEND_URL must match the HTTPS origin in the deployment connect-src policy.');
  }
}

// Work on a copy and validate the resulting header before anyone writes it.
export function productionPolicy(api, source = hostingPolicy()) {
  const policy = structuredClone(source);
  const { entry, rule } = connectRule(policy);
  entry.value = entry.value.replace(rule, () => self + ' ' + api);
  validateApi(policy, api, true);
  return policy;
}

// Inspect the emitted files, including the lazy admin chunk, after Vite
// removes the staging-only branches. Never log a matching bundle fragment.
export function checkPublicBundle(bundle, initialSetup = false) {
  const stagingOnly = /\b(?:demo|staging|fictional|testers?)\b|test inbox|invited account|interactive example|try a skill match|sample frontend job|hireonyx\.test|\/api\/admin\/enrollment|set up password|send setup code/i;
  for (const file of Object.values(bundle)) {
    if (file.type !== 'chunk' && !/\.html$/i.test(file.fileName)) continue;
    const text = file.type === 'chunk' ? file.code : Buffer.from(file.source).toString();
    if (stagingOnly.test(text)) throw new Error('Staging-only content detected in the public build: ' + file.fileName);
    if (!initialSetup && /\/api\/admin\/setup|Authenticator setup QR code/.test(text)) {
      throw new Error('Reviewer setup content detected in the open build: ' + file.fileName);
    }
  }
}

// Never edit the source policy during a build.
export function stagingPolicy(api) {
  if (!stagingOrigin.test(api ?? '')) {
    throw new Error('Set VITE_BACKEND_URL to the exact staging Render HTTPS origin.');
  }
  const { headers, rewrites } = hostingPolicy();
  const { entry, rule } = connectRule({ headers });
  if (rule === self + ' ' + api) throw new Error('Choose a staging Render API separate from the public API.');
  entry.value = entry.value.replace(rule, self + ' ' + api);
  headers.find(item => item.source === '/(.*)').headers.push({ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' });
  return { policy: { headers, rewrites }, csp: entry.value };
}
