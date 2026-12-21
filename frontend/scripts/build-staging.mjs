// One-off upload to a separate Vercel Drop project. Never edit the public
// project's CSP or include server configuration in the output.
import { readFile, writeFile } from 'node:fs/promises';
import { build } from 'vite';

const api = process.env.VITE_BACKEND_URL;
if (!/^https:\/\/[a-z0-9][a-z0-9-]{0,61}[a-z0-9]\.onrender\.com$/.test(api ?? '')) {
  throw new Error('Set VITE_BACKEND_URL to the exact staging Render HTTPS origin.');
}
const { headers, rewrites } = JSON.parse(await readFile('vercel.json', 'utf8'));
const rules = headers.find(item => item.source === '/(.*)').headers;
const csp = rules.find(entry => entry.key === 'Content-Security-Policy');
if (!/connect-src 'self' https:\/\/[^;]+;/.test(csp.value)) throw new Error('Check the staging policy.');
csp.value = csp.value.replace(/connect-src [^;]+;/, "connect-src 'self' " + api + ';');
rules.push({ key: 'X-Robots-Tag', value: 'noindex, nofollow, noarchive' });
process.env.VITE_STAGING_ACCESS = 'true';
await build({ envDir: false });
const index = await readFile('dist/index.html', 'utf8');
// frame-ancestors is a response-header directive only.
const meta = csp.value.replace(/; frame-ancestors [^;]+/, '').replaceAll('"', '&quot;');
const html = index.replace('<head>', '<head>\n    <meta name="robots" content="noindex,nofollow,noarchive">' +
  '<meta name="referrer" content="no-referrer"><meta http-equiv="Content-Security-Policy" content="' + meta + '">')
  .replace('<body>', '<body><aside aria-label="Staging" style="background:#182431;color:white;font:500 13px/1.45 system-ui;text-align:center;padding:7px 14px">HireOnyx staging &nbsp;·&nbsp; Invited testers only. Use fictional details and sample PDFs.</aside>');
await Promise.all([
  writeFile('dist/index.html', html),
  writeFile('dist/vercel.json', JSON.stringify({ headers, rewrites })),
  writeFile('dist/robots.txt', 'User-agent: *\nDisallow: /\n'),
]);
