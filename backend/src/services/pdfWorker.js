// One upload per short-lived child process. The API limits runtime and JS heap.
// No PDF bytes, metadata, parser exceptions or console output go to the logs.
const { PDFParse } = require(process.argv[4]);

async function readDocument(buffer) {
  const parser = new PDFParse({ data: buffer, isEvalSupported: false, stopAtErrors: true, useWasm: false,
    useWorkerFetch: false, enableXfa: false, useSystemFonts: false, maxImageSize: 10_000_000 });
  try {
    const { total } = await parser.getInfo();
    if (total > 10) return { error: 'pages' };

    const { pages } = await parser.getText({ first: 10, pageJoiner: '' });
    const text = pages.map(page => page.text).join('\n\n').replaceAll('\0', '').trim();
    if (text.length > 30_000) return { error: 'length' };
    if (!/[\p{L}\p{N}]/u.test(text)) return { error: 'empty' };
    return { text };
  } finally {
    await parser.destroy();
  }
}

process.once('message', async buffer => {
  const result = await readDocument(buffer).catch(() => ({ error: 'invalid' }));
  process.send(result, error => process.exit(error ? 1 : 0));
});
