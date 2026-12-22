// This process handles a single in-memory upload. Do not return source data,
// metadata or PDF.js diagnostic messages to the API.
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const [, , assets, ...bootstrap] = process.argv;
const { createCanvas } = require('@napi-rs/canvas');
const { boundedCanvasFactory, MAX_PIXELS } = require('./pdfCanvas');

async function rasterize(buffer) {
  const { getDocument } = await import(pathToFileURL(join(assets, 'legacy/build/pdf.mjs')));
  // Node 24.20+ can revoke bootstrap permissions before processing user bytes.
  process.permission?.drop?.('addon');
  for (const path of bootstrap) process.permission?.drop?.('fs.read', path);
  const task = getDocument({
    data: new Uint8Array(buffer), isEvalSupported: false, enableXfa: false,
    useWasm: false, useWorkerFetch: false, useSystemFonts: false, disableFontFace: true,
    standardFontDataUrl: join(assets, 'standard_fonts') + '/',
    cMapUrl: join(assets, 'cmaps') + '/',
    stopAtErrors: true, maxImageSize: MAX_PIXELS, CanvasFactory: boundedCanvasFactory(createCanvas),
  });
  try {
    const doc = await task.promise;
    if (doc.numPages < 1 || doc.numPages > 5) return { error: 'applicationPages' };
    const pages = [];
    let bytes = 0;
    let visible = false;
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const size = page.getViewport({ scale: 1 });
      const edge = Math.max(size.width, size.height);
      if (!(Math.min(size.width, size.height) >= 48 && edge <= 2400)) return { error: 'dimensions' };
      const viewport = page.getViewport({ scale: Math.min(2.25, 1920 / edge) });
      const width = Math.ceil(viewport.width), height = Math.ceil(viewport.height);
      const canvas = createCanvas(width, height);
      try {
        await page.render({ canvas, viewport, background: '#fff' }).promise;
        // Avoid allocating a second full-size pixel buffer to check visibility.
        for (let y = 0; !visible && y < height; y += 64) {
          const { data } = canvas.getContext('2d').getImageData(0, y, width, Math.min(64, height - y));
          visible = data.some(channel => channel < 240);
        }
        const jpeg = canvas.encodeSync('jpeg', 92);
        bytes += jpeg.length;
        if (bytes > 8 * 1024 * 1024) return { error: 'renderSize' };
        pages.push({ w: Math.round(size.width), h: Math.round(size.height), width, height, jpeg });
      } finally {
        canvas.width = canvas.height = 1;
        page.cleanup();
      }
    }
    return visible ? { pages } : { error: 'blank' };
  } finally {
    await task.destroy();
  }
}

process.once('message', async buffer => {
  const result = await rasterize(buffer).catch(() => ({ error: 'invalid' }));
  process.send(result, error => process.exit(error ? 1 : 0));
});
