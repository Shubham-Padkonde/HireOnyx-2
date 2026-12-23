// Keep raw SARIF and source snippets on the ephemeral runner. The public
// log contains counts, validated rule identifiers and fixed review categories.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = process.argv[2];
const files = readdirSync(directory).filter(name => name.endsWith('.sarif'));
if (!files.length) throw new Error('Missing CodeQL output.');
const counts = new Map();
// Group by responsibility without logging paths, line numbers, messages,
// identifiers from source code or arbitrary strings supplied by a report.
// A classification never changes whether a result blocks the release.
function area(result) {
  const uri = result?.locations?.[0]?.physicalLocation?.artifactLocation?.uri;
  if (typeof uri !== 'string') return 'unclassified';
  if (/(?:^|\/)(test|quality)\//.test(uri) || uri.includes('.test.')) return 'test fixtures';
  if (uri.endsWith('/passwordScreening.js')) return 'offline screening';
  if (uri.endsWith('/jobs.controller.js')) return 'job listings';
  if (uri.endsWith('/applications.controller.js')) return 'application views';
  if (uri.endsWith('/bookmarks.controller.js')) return 'saved jobs';
  if (uri.includes('/middleware/')) return 'request middleware';
  if (uri.includes('/routes/')) return 'HTTP routes';
  if (uri.includes('/controllers/')) return 'other controllers';
  if (uri.includes('/services/')) return 'other services';
  if (uri.includes('frontend/')) return 'browser';
  if (uri.includes('backend/')) return 'server infrastructure';
  return 'unclassified';
}

let runs = 0;
for (const file of files) {
  const report = JSON.parse(readFileSync(join(directory, file), 'utf8'));
  if (report.version !== '2.1.0' || !Array.isArray(report.runs) || !report.runs.length) {
    throw new Error('No completed SARIF analysis.');
  }
  for (const run of report.runs) {
    if (run.tool?.driver?.name !== 'CodeQL' || !Array.isArray(run.results) ||
        !run.invocations?.length || !run.invocations.every(item => item.executionSuccessful === true)) {
      throw new Error('Incomplete CodeQL analysis.');
    }
    runs++;
    for (const result of run.results) {
      if (!result || typeof result !== 'object') throw new Error('Malformed CodeQL result.');
      const id = typeof result.ruleId === 'string' && /^[a-z0-9._/-]{1,100}$/i.test(result.ruleId)
        ? result.ruleId : 'unknown';
      const key = area(result) + ' / ' + id;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
  }
}
console.log('CodeQL runs completed:', runs);
for (const [rule, count] of counts) console.log('Review required:', rule, count);
if (counts.size) process.exitCode = 1;
else console.log('No findings reported.');
