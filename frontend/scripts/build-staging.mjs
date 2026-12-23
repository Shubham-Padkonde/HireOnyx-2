// One-off upload to a separate Vercel Drop project. Never edit the public
// project's CSP or include server configuration in the output.
import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'vite';
import { buildConfig } from '../vite.config.js';
import { stagingPolicy } from './deployment-policy.mjs';

const { policy, csp } = stagingPolicy(process.env.VITE_BACKEND_URL);
const commit = process.env.STAGING_COMMIT;
if (commit !== undefined && !/^[a-f0-9]{40}$/.test(commit)) throw new Error('Invalid staging revision.');
const release = commit ? ' · Build ' + commit.slice(0, 12) : '';
process.env.VITE_STAGING_ACCESS = 'true';
await build({ ...buildConfig(policy), configFile: false, envDir: false });
const index = await readFile('dist/index.html', 'utf8');
// frame-ancestors is a response-header directive only.
const meta = csp.replace(/; frame-ancestors [^;]+/, '').replaceAll('"', '&quot;');
const html = index.replace('<head>', '<head>\n    <meta name="robots" content="noindex,nofollow,noarchive">' +
  '<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="' + meta + '">')
  .replace('<body>', '<body><aside aria-label="Staging" style="background:#182431;color:white;font:500 13px/1.45 system-ui;padding:5px var(--gutter,16px)">HireOnyx staging &nbsp;·&nbsp; Invited testers only. Use fictional details and sample PDFs.' + release + '</aside>');
await Promise.all([
  writeFile('dist/index.html', html),
  writeFile('dist/vercel.json', JSON.stringify(policy)),
  writeFile('dist/robots.txt', 'User-agent: *\nDisallow: /\n'),
]);
