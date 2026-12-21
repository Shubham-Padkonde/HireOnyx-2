// This process handles a single in-memory upload. Do not return source data,
// metadata or PDF.js diagnostic messages to the API.
const { join } = require('node:path');
const { pathToFileURL } = require('node:url');
const [, , assets, native] = process.argv;
const { createCanvas } = require(join(native, 'canvas'));
const MAX_PIXELS = 10_000_000;

// Bound the scratch canvases PDF.js uses for background layers and page images.
class LimitedCanvases {
  create(width, height) {
    if (!(width > 0 && height > 0 && width <= 10000 && height <= 10000 && width * height <= MAX_PIXELS)) {
      throw new RangeError();
    }
    const canvas = createCanvas(Math.ceil(width), Math.ceil(height));
    return { canvas, context: canvas.getContext('2d') };
  }

  reset(target, width, height) {
    this.destroy(target);
    Object.assign(target, this.create(width, height));
  }

  destroy(target) {
    target.canvas.width = target.canvas.height = 1;
    target.canvas = target.context = null;
  }
}

async function rasterize(buffer) {
  const { getDocument } = await import(pathToFileURL(join(assets, 'legacy/build/pdf.mjs')));
  const task = getDocument({
    data: new Uint8Array(buffer), isEvalSupported: false, enableXfa: false,
    useWasm: false, useWorkerFetch: false, useSystemFonts: false, disableFontFace: true,
    standardFontDataUrl: join(assets, 'standard_fonts') + '/',
    cMapUrl: join(assets, 'cmaps') + '/',
    stopAtErrors: true, maxImageSize: MAX_PIXELS, CanvasFactory: LimitedCanvases,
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
      await page.render({ canvas, viewport, background: '#fff' }).promise;
      if (!visible) {
        const { data } = canvas.getContext('2d').getImageData(0, 0, width, height);
        visible = data.some(channel => channel < 240);
      }
      const jpeg = canvas.encodeSync('jpeg', 92);
      bytes += jpeg.length;
      if (bytes > 8 * 1024 * 1024) return { error: 'renderSize' };
      pages.push({ w: Math.round(size.width), h: Math.round(size.height), width, height, jpeg });
      page.cleanup();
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
