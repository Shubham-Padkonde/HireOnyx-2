// One upload per short-lived child process. The API limits runtime and JS heap.
// No PDF bytes, metadata, parser exceptions or console output go to the logs.
const [, , parserPath, ...bootstrap] = process.argv;
const { PDFParse } = require(parserPath);
// PDF.js needs the canvas addon during startup, even when extracting text.
process.permission?.drop?.('addon');
for (const path of bootstrap) process.permission?.drop?.('fs.read', path);

async function readDocument(buffer) {
  const parser = new PDFParse({ data: buffer, isEvalSupported: false, stopAtErrors: true, useWasm: false,
    useWorkerFetch: false, enableXfa: false, useSystemFonts: false, maxImageSize: 10_000_000 });
  try {
    const { total } = await parser.getInfo();
    if (total > 10) return { error: 'pages' };

    let text = '';
    for (let i = 1; i <= total; i++) {
      const { pages } = await parser.getText({ partial: [i], pageJoiner: '' });
      const page = pages[0].text.replaceAll('\0', '').trim();
      if (!page) continue;
      if (text) text += '\n\n';
      if (text.length + page.length > 30_000) return { error: 'length' };
      text += page;
    }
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
