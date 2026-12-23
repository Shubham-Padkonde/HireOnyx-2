// Run in the service runtime with PDF_ISOLATION=strict. No database, bucket,
// real document, email or remote endpoint is used by this check.
let stage = 'strict Linux worker policy';
async function verify() {
  // Import runs the same post-exec kernel check as API startup.
  if (!require('../src/services/pdfWorkerLimits').strict) throw new Error();
  const { flattenResume } = require('../src/services/flattenResume');
  const { extractTextFromPDF } = require('../src/services/resumeParserService');
  const { pdf } = require('../test/pdf-fixtures');
  const input = pdf(['Fictional document for HireOnyx isolation check'], 5, 12);
  stage = 'text extraction';
  const text = await extractTextFromPDF(input);
  if ((text.match(/HireOnyx isolation check/g) ?? []).length !== 5) throw new Error();
  stage = 'five-page rendering';
  const output = await flattenResume(input);
  stage = 'five-page scan rendering';
  const scan = await flattenResume(output);
  for (const bytes of [output, scan]) {
    if ((bytes.toString('latin1').match(/\/Subtype \/Image\b/g) ?? []).length !== 5) throw new Error();
  }
  console.log('Strict PDF isolation passed. Kernel limits, socket and file mutation probes, text and five-page rendering verified.');
  console.log('Separate host checks still required for filesystem isolation, memory cgroups and network policy.');
}
verify().catch(() => {
  console.error('PDF isolation check failed at ' + stage + '. See PDF-ISOLATION.md.');
  process.exitCode = 1;
});
