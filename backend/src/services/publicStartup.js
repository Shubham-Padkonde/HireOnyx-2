// Also served verbatim as a classic, network-only service worker. Keep this
// file self-contained and public. Never interpolate the request into the page.
function isDiscovery(path) {
  return path === '/' || /^\/(?:(?:jobs|locations)(?:\/[a-zA-Z0-9_-]+)?|privacy)\/?$/.test(path);
}

function startingPage() {
  const nonce = crypto.randomUUID().replaceAll('-', '');
  const headers = {
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Security-Policy': `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; ` +
      "connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex', 'Retry-After': '2',
  };
  const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Connecting to HireOnyx</title>
<style nonce="${nonce}">
body{margin:0;background:#0e1d31;color:#f5f7fb;font:1.08rem/1.6 system-ui,sans-serif}
main{max-width:32rem;padding:14vh 7vw;margin:auto}
header{display:flex;align-items:center;gap:.6rem;color:#ffdbbd;font-size:1.3rem;font-weight:700}
h1{font-size:clamp(2rem,7vw,3rem);line-height:1.1;letter-spacing:-.04em;margin:2.5rem 0 1rem}
p{color:#cad5e2}button{border:none;border-radius:.7rem;background:#ffdbbd;color:#0e1d31;
font:inherit;font-weight:650;padding:.7rem 1.4rem;margin-top:.6rem;cursor:pointer}
button:focus-visible{outline:3px solid white;outline-offset:5px}
</style><main>
<header><svg aria-hidden="true" width="38" viewBox="0 0 40 32" fill="currentColor"><path d="M0 29 15 3l6 10L27 3l13 26h-6L26.6 14 18 29h-6l6-10-3-5L6 29zM22 29l5-9 4.5 9z"/></svg>HireOnyx</header>
<h1>Connecting to the job board</h1>
<p role="status">We can’t reach HireOnyx yet. Try again in a moment.</p>
<button type="button" hidden>Try again</button><noscript>Refresh this page to retry.</noscript>
</main>
<script nonce="${nonce}">
const button = document.querySelector('button');
button.hidden = false;
button.onclick = () => location.reload();
const message = document.querySelector('p');
let stopped = false;
window.addEventListener('pagehide', () => { stopped = true; }, { once: true });
async function recover() {
  // If the gateway still fails after a successful probe, avoid a reload loop.
  if (performance.getEntriesByType('navigation')[0]?.type === 'reload') return;
  message.textContent = 'This can take a minute. We’ll reopen this page when HireOnyx is ready.';
  for (const delay of [2, 3, 5, 8, 8, 8, 8, 8]) {
    await new Promise(resolve => setTimeout(resolve, delay * 1000));
    if (stopped) return;
    try {
      const response = await fetch('/api/health', {
        cache: 'no-store', credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
        signal: AbortSignal.timeout(4000), headers: { Accept: 'application/json' }
      });
      if (response.ok && (await response.json()).status === 'ok' && !stopped) {
        location.reload();
        return;
      }
    } catch { /* The host may still be starting. */ }
  }
  message.textContent = 'The job board is still unavailable. Please try again later.';
}
recover();
</script></html>`;
  return { headers, html };
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { isDiscovery, startingPage };
} else if (typeof ServiceWorkerGlobalScope !== 'undefined' && self instanceof ServiceWorkerGlobalScope) {
  self.addEventListener('fetch', event => {
    const request = event.request;
    if (request.method !== 'GET' || request.mode !== 'navigate' ||
        request.destination !== 'document' || request.headers.has('Authorization')) return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin || !isDiscovery(url.pathname)) return;
    event.respondWith((async () => {
      try {
        const response = await fetch(request);
        if (![502, 503, 504].includes(response.status)) return response;
        void response.body?.cancel().catch(() => {});
      } catch { /* Network unavailable. Use the same bounded retry screen. */ }
      const { headers, html } = startingPage();
      return new Response(html, { status: 503, headers });
    })());
  });
}
