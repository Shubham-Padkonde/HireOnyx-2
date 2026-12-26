// Post-deploy guard for the single public Render service. No dependencies.
// Keep it on an exclusive trusted runner, outside both the app and PR builds.
const { execFileSync } = require('node:child_process');
const { isDeepStrictEqual } = require('node:util');
const { setTimeout: delay } = require('node:timers/promises');
const { checks } = require('../../backend/scripts/check-uptime');
const contract = require('./compatibility.json');

const publicOrigin = 'https://hireonyx.vellnorth.com';
const sha = /^[a-f0-9]{40}$/;
const deployId = /^dep-[a-z0-9]{8,64}$/;
const pending = ['created', 'queued', 'build_in_progress', 'pre_deploy_in_progress', 'update_in_progress'];
const inactive = ['deactivated', 'build_failed', 'update_failed', 'pre_deploy_failed', 'canceled'];

function readContract(commit) {
  return JSON.parse(execFileSync('git', ['--no-replace-objects', 'show', commit + ':operations/rollout/compatibility.json'], {
    cwd: __dirname, encoding: 'utf8', timeout: 5000, maxBuffer: 4096, stdio: ['ignore', 'pipe', 'ignore'],
    // Git never needs the Render credential.
    env: { PATH: process.env.PATH, GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
  }));
}

async function readBody(response) {
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 65536) throw new Error('Response too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// A cold start, gateway error, stale response, transport problem or ambiguous
// identity is insufficient evidence to mutate a deployment.
async function sample(request, release, now) {
  if (!['/api/health', '/login', '/api/jobs/locations'].every(path => checks.some(check => check.path === path))) {
    return 'unknown';
  }
  const outcomes = await Promise.all(checks.map(async check => {
    try {
      const response = await request(publicOrigin + check.path, {
        headers: { Accept: check.type, 'X-HireOnyx-Fresh': '1' },
      });
      const type = response.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
      const health = check.path === '/api/health';
      if (type !== check.type || response.status !== 200) {
        await response.body?.cancel();
        if (!health && [404, 500].includes(response.status) && type === check.type) {
          return check.path + ':' + response.status;
        }
        return 'unknown';
      }
      const body = await readBody(response);
      const valid = check.valid(body, now());
      if (health) return valid && JSON.parse(body).release === release ? 'ok' : 'unknown';
      return valid ? 'ok' : check.path + ':invalid';
    } catch { return 'unknown'; }
  }));
  if (outcomes.includes('unknown')) return 'unknown';
  return outcomes.filter(outcome => outcome !== 'ok').join(',') || 'ok';
}

function matches(deploy, id, release) {
  return deploy?.id === id && deploy.commit?.id === release;
}

async function guard(env, { apply = false, fetchImpl = fetch, now = Date.now, sleep = delay, load = readContract } = {}) {
  const { RENDER_SERVICE_ID: service, RENDER_API_KEY: key, EXPECTED_DEPLOY_ID: id, EXPECTED_SHA: expected,
    KNOWN_GOOD_DEPLOY_ID: goodId, KNOWN_GOOD_SHA: good } = env;
  if (!/^srv-[a-z0-9]{8,64}$/.test(service) || !key || !deployId.test(id) || !sha.test(expected)) return 'configuration';
  let attempted = false;
  const request = (url, options) => fetchImpl(url, {
    ...options, credentials: 'omit', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(12000),
  });
  async function render(path, body) {
    const response = await request('https://api.render.com/v1/services/' + service + path, {
      headers: { Authorization: 'Bearer ' + key, Accept: 'application/json', ...(body && { 'Content-Type': 'application/json' }) },
      method: body ? 'POST' : 'GET', body: body && JSON.stringify(body),
    });
    if (response.status !== (body ? 201 : 200)) {
      await response.body?.cancel();
      throw new Error('Unexpected Render status.');
    }
    return JSON.parse(await readBody(response));
  }
  async function history() {
    const list = await render('/deploys?limit=10');
    return list.map(entry => entry.deploy);
  }
  async function verifyCurrent() {
    const data = await render('');
    const [live, ...past] = await history();
    const age = now() - Date.parse(live?.finishedAt);
    if (data.id !== service || data.name !== 'hireonyx-public' || data.type !== 'web_service' ||
        data.suspended !== 'not_suspended' || data.serviceDetails?.plan !== 'free' ||
        data.serviceDetails.url !== 'https://hireonyx-public.onrender.com' ||
        !/^https:\/\/github\.com\/Shubham-Padkonde\/HireOnyx-2(?:\.git)?$/i.test(data.repo) ||
        !matches(live, id, expected) || live.status !== 'live' ||
        !past.every(row => inactive.includes(row.status) && Date.parse(row.createdAt) < Date.parse(live.createdAt))) {
      throw new Error('Unexpected service or deploy.');
    }
    const previous = past.filter(row => row.status === 'deactivated')
      .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
    return data.autoDeploy === 'no' && (data.autoDeployTrigger ?? 'off') === 'off' &&
      ['manual', 'api', 'new_commit', 'deploy_hook'].includes(live.trigger) && age >= 0 && age <= 15 * 60000 &&
      Date.parse(live.createdAt) <= Date.parse(live.finishedAt) &&
      matches(previous, goodId, good) && Date.parse(previous.createdAt) <= Date.parse(previous.finishedAt) &&
      Date.parse(previous.finishedAt) <= Date.parse(live.createdAt) &&
      now() - Date.parse(previous.createdAt) < 7 * 86400000;
  }

  try {
    if (apply && (!deployId.test(goodId) || !sha.test(good) || id === goodId || expected === good ||
        env.ROLLBACK_REVIEWED !== id + '/' + goodId ||
        ![expected, good].every(commit => isDeepStrictEqual(load(commit), contract)))) return 'incompatible';
    const eligible = await verifyCurrent();
    const outcomes = [];
    for (let n = 0; n < 4; n++) {
      if (n) await sleep(20000);
      const result = await sample(request, expected, now);
      if (result === 'ok') {
        await verifyCurrent();
        return 'healthy';
      }
      outcomes.push(result);
    }
    if (outcomes.includes('unknown') || new Set(outcomes).size !== 1) return 'inconclusive';
    if (!apply) return 'unhealthy';
    if (!eligible || !await verifyCurrent()) return 'blocked';

    // Render has no compare-and-swap rollback. Keep this immediately after
    // the second identity check, under the same release runner lock.
    attempted = true;
    const receipt = await render('/rollback', { deployId: goodId });
    if (!deployId.test(receipt.id) || [id, goodId].includes(receipt.id)) return 'unconfirmed';
    for (let n = 0; n < 12; n++) {
      await sleep(10000);
      const [head] = await history();
      if (!matches(head, receipt.id, good) || head.trigger !== 'rollback') return 'unconfirmed';
      if (pending.includes(head.status)) continue;
      if (head.status !== 'live') return 'unconfirmed';
      if (await sample(request, good, now) === 'ok') {
        const [verified] = await history();
        return matches(verified, receipt.id, good) && verified.status === 'live' ? 'restored' : 'unconfirmed';
      }
    }
    return 'unconfirmed';
  } catch {
    // Never echo response bodies, thrown messages, secrets or provider IDs.
    return attempted ? 'unconfirmed' : 'blocked';
  }
}

if (require.main === module) {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args[0] && args[0] !== '--apply')) {
    console.error('Usage: node operations/rollout/guard.js [--apply]');
    process.exitCode = 1;
  } else {
    guard(process.env, { apply: args[0] === '--apply' }).then(result => {
      console.log('Public release guard:', result);
      process.exitCode = result === 'healthy' ? 0 : result === 'restored' ? 2 : 1;
    }).catch(() => { console.error('Public release guard failed.'); process.exitCode = 1; });
  }
}

module.exports = { guard, readContract };
