const { once } = require('node:events');
const { pdfQueue } = require('../src/services/pdfQueue');
async function start() {
  if (process.env.PDF_ISOLATION !== 'strict') throw new Error();
  const queue = pdfQueue(process.env);
  if (!queue) throw new Error();
  const stop = new AbortController();
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => stop.abort());
  try {
    if (!queue.client.isReady) await once(queue.client, 'ready', { signal: AbortSignal.timeout(8000) });
    await queue.work(stop.signal);
  } finally { queue.close(); }
}
start().catch(() => {
  console.error(JSON.stringify({ event: 'pdf.worker.unavailable' }));
  process.exitCode = 1;
});
