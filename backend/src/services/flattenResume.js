const { processPdf, MAX_PDF_BYTES, ResumeError } = require('./pdfProcess');
const MAX_OUTPUT = 8 * 1024 * 1024;

// Create a fresh file. All PDF syntax comes from here. The only variable data
// are bounded numbers and newly encoded pixels, never objects from the upload.
function documentFromPages(pages) {
  if (!Array.isArray(pages) || pages.length < 1 || pages.length > 5) throw new ResumeError('invalid');
  const data = [];
  let length = 0;
  const offsets = [];
  function write(chunk) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk, 'latin1');
    length += bytes.length;
    if (length > MAX_OUTPUT) throw new ResumeError('renderSize');
    data.push(bytes);
  }
  function object(dict, stream) {
    offsets.push(length);
    write(`${offsets.length} 0 obj\n<< ${dict}`);
    if (stream) {
      write(` /Length ${stream.length} >>\nstream\n`);
      write(stream);
      write('\nendstream');
    } else write(' >>');
    write('\nendobj\n');
  }

  write('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  object('/Type /Catalog /Pages 2 0 R');
  const refs = pages.map((_, i) => `${3 * i + 3} 0 R`);
  object(`/Type /Pages /Count ${pages.length} /Kids [${refs.join(' ')}]`);
  for (const { w, h, width, height, jpeg } of pages) {
    if (![w, h, width, height].every(x => Number.isInteger(x) && x > 0 && x <= 2400) ||
        !Buffer.isBuffer(jpeg) || jpeg[0] !== 255 || jpeg[1] !== 216 || jpeg.at(-2) !== 255 || jpeg.at(-1) !== 217) {
      throw new ResumeError('invalid');
    }
    const n = offsets.length + 1;
    object(`/Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${n + 1} 0 R ` +
      `/Resources << /XObject << /PageImage ${n + 2} 0 R >> >>`);
    object('', `q ${w} 0 0 ${h} 0 0 cm /PageImage Do Q`);
    object(`/Type /XObject /Subtype /Image /Width ${width} /Height ${height} ` +
      '/ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', jpeg);
  }
  const start = length;
  const count = offsets.length + 1;
  write(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (const offset of offsets) write(String(offset).padStart(10, '0') + ' 00000 n \n');
  write(`trailer\n<< /Size ${count} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`);
  return Buffer.concat(data, length);
}

async function flattenResume(buffer, signal) {
  if (signal?.aborted || !Buffer.isBuffer(buffer) || buffer.length > MAX_PDF_BYTES ||
      !/^%PDF-(?:1\.[0-7]|2\.0)[\r\n]/.test(buffer.subarray(0, 9).toString('latin1')) ||
      !/%%EOF[\r\n\t ]*$/.test(buffer.subarray(-1024).toString('latin1'))) {
    throw new ResumeError('invalid');
  }
  return documentFromPages(await processPdf(buffer, signal, 'render'));
}

module.exports = { flattenResume };
