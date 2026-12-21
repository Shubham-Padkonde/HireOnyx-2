const test = require('node:test');
const assert = require('node:assert/strict');
const { dirname, join } = require('node:path');
const { createCanvas } = require('@napi-rs/canvas');
const { pdf, resume } = require('./pdf-fixtures');
const { flattenResume } = require('../src/services/flattenResume');
const { boundedCanvasFactory } = require('../src/services/pdfCanvas');
const { ResumeError, MAX_PDF_BYTES } = require('../src/services/resumeParserService');

test('scratch canvas budget counts rounded pixels across layers and releases them on reset and destroy', () => {
  const CanvasFactory = boundedCanvasFactory((width, height) => ({ width, height, getContext: () => ({}) }));
  const layers = new CanvasFactory();
  assert.throws(() => layers.create(1000.1, 9999), RangeError);
  const first = layers.create(4000, 2500);
  const second = layers.create(3000, 2000);
  assert.throws(() => layers.create(1, 1), RangeError);
  layers.reset(first, 2000, 2500);
  layers.create(2000, 2500);
  assert.throws(() => layers.create(1, 1), RangeError);
  layers.destroy(second);
  layers.destroy(second);
  layers.create(3000, 2000);
  assert.throws(() => layers.create(1, 1), RangeError);
});

async function inspect(bytes) {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const doc = await getDocument({
    data: Uint8Array.from(bytes), isEvalSupported: false, stopAtErrors: true,
    standardFontDataUrl: join(dirname(require.resolve('pdfjs-dist/package.json')), 'standard_fonts') + '/',
  }).promise;
  try {
    assert.equal(doc.numPages, 2);
    const page = await doc.getPage(2);
    assert.deepEqual(page.view, [0, 0, 600, 800]);
    const viewport = page.getViewport({ scale: 2.25 });
    const canvas = createCanvas(viewport.width, viewport.height);
    await page.render({ canvas, viewport }).promise;
    return {
      pixels: canvas.getContext('2d').getImageData(0, 0, 300, 60).data,
      text: (await page.getTextContent()).items,
    };
  } finally {
    await doc.destroy();
  }
}

test('a fresh image-only PDF preserves the rendered text region and page geometry', async () => {
  const source = pdf(['Review Analyst 326'], 2, 11);
  const output = await flattenResume(source);
  assert(output.length <= 8 * 1024 * 1024);
  assert.doesNotMatch(output.toString('latin1'), /Review Analyst|\/Font\b|\/Annots\b|\/Metadata\b|\/Names\b|\/OpenAction\b/);
  const before = await inspect(source);
  const after = await inspect(output);
  assert(before.text.length > 0);
  assert.deepEqual(after.text, []);
  assert(after.pixels.filter(channel => channel < 180).length > 1000);
  const error = before.pixels.reduce((sum, c, index) => sum + Math.abs(c - after.pixels[index]), 0);
  assert(error / before.pixels.length < 4, 'text pixels should remain visually similar after JPEG encoding');

  // The output of the first run is also a representative image-only input.
  const scan = await inspect(await flattenResume(output));
  assert(scan.pixels.filter(channel => channel < 180).length > 1000);
});

test('invalid, oversized, empty and excessive-page uploads produce safe errors', async () => {
  for (const [source, code] of [
    [Buffer.from('not a PDF'), 'invalid'],
    [Buffer.concat([resume, Buffer.from('trailing bytes')]), 'invalid'],
    [Buffer.concat([resume, Buffer.alloc(MAX_PDF_BYTES), Buffer.from('%%EOF')]), 'invalid'],
    [Buffer.from('%PDF-1.4\ninvalid\n%%EOF'), 'invalid'],
    [pdf([]), 'blank'],
    [pdf(['Example'], 6), 'applicationPages'],
    [Buffer.from(resume.toString().replace('600 800', '001 800')), 'dimensions'],
  ]) {
    await assert.rejects(flattenResume(source), err => err instanceof ResumeError && err.code === code);
  }
});

test('five pages with content near the bottom render completely', async () => {
  const source = Buffer.from(pdf(['Fictional intern'], 5, 11).toString().replace('790 Td', '010 Td'));
  const output = await flattenResume(source);
  assert.equal(output.toString('latin1').match(/\/Subtype \/Image\b/g)?.length, 5);
});

test('a burst of uploads is bounded and aborts terminate the workers', async () => {
  const controller = new AbortController();
  const a = flattenResume(resume, controller.signal);
  await assert.rejects(flattenResume(resume, controller.signal), { code: 'busy' });
  await assert.rejects(flattenResume(resume), { code: 'busy' });
  controller.abort();
  await assert.rejects(a, { code: 'invalid' });
  await assert.rejects(flattenResume(resume, controller.signal), { code: 'invalid' });
  assert((await flattenResume(resume)).length > 0, 'an exited worker releases the slot');
});
