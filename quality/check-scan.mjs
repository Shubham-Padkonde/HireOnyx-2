// Keep raw SARIF and source snippets on the ephemeral runner. The public
// log contains only counts and validated CodeQL rule identifiers.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const directory = process.argv[2];
const files = readdirSync(directory).filter(name => name.endsWith('.sarif'));
if (!files.length) throw new Error('Missing CodeQL output.');
const counts = new Map();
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
      const id = typeof result.ruleId === 'string' && /^[a-z0-9._/-]{1,100}$/i.test(result.ruleId)
        ? result.ruleId : 'unknown';
      counts.set(id, (counts.get(id) ?? 0) + 1);
    }
  }
}
console.log('CodeQL runs completed:', runs);
for (const [rule, count] of counts) console.log('Review required:', rule, count);
if (counts.size) process.exitCode = 1;
else console.log('No findings reported.');
