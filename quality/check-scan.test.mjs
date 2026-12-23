import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const gate = fileURLToPath(new URL('./check-scan.mjs', import.meta.url));
const clean = {
  tool: { driver: { name: 'CodeQL' } },
  invocations: [{ executionSuccessful: true }],
  results: [],
};

function review(t, ...runs) {
  const dir = mkdtempSync(join(tmpdir(), 'codeql-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  if (runs.length) writeFileSync(join(dir, 'test.sarif'), JSON.stringify({ version: '2.1.0', runs }));
  return spawnSync(process.execPath, [gate, dir], { encoding: 'utf8' });
}

test('a complete clean analysis passes', t => {
  assert.equal(review(t, clean).status, 0);
});

test('an absent or incomplete analysis cannot pass alongside a clean one', t => {
  assert.equal(review(t).status, 1);
  for (const invocations of [[], [{ executionSuccessful: false }]]) {
    assert.equal(review(t, clean, { ...clean, invocations }).status, 1);
  }
});

test('findings fail the gate without echoing messages, paths or unsafe identifiers', t => {
  const results = [{ ruleId: 'js/example', message: { text: 'private example' } },
    { ruleId: '::error::private', locations: [{ physicalLocation: { artifactLocation: { uri: 'private' } } }] }];
  const report = review(t, clean, { ...clean, results });
  assert.equal(report.status, 1);
  assert.match(report.stdout, /js\/example 1/);
  assert.doesNotMatch(report.stdout + report.stderr, /private/);
});
