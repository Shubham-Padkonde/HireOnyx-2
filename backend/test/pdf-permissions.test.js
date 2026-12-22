const test = require('node:test');
const assert = require('node:assert/strict');
const childProcess = require('node:child_process');
const { dirname } = require('node:path');
const { resume } = require('./pdf-fixtures');

// Check permissions inside the real child without granting the worker access
// to the test directory or adding a diagnostic API to the production worker.
const checkPermissions = `
  import assert from 'node:assert/strict';
  import { extname, join } from 'node:path';
  const permissions = process.permission;
  assert(permissions);
  assert(!permissions.has('child'));
  assert(!permissions.has('fs.write'));
  const startupPaths = process.argv.slice(3).map(path => extname(path) ? path : join(path, 'package.json'));
  for (const path of startupPaths) assert(permissions.has('fs.read', path));
  if (permissions.drop) {
    const send = process.send.bind(process);
    process.send = (...args) => {
      assert(!permissions.has('addon'));
      for (const path of startupPaths) assert(!permissions.has('fs.read', path));
      return send(...args);
    };
  }
`;

// Only the test preload gets access to the worker's own limit report.
const checkLimits = `
  import { readFileSync } from 'node:fs';
  const limits = readFileSync('/proc/self/limits', 'utf8');
  for (const [name, cap] of [
    ['Max cpu time', process.argv[1].endsWith('flattenWorker.js') ? 12 : 6],
    ['Max open files', 64],
    ['Max core file size', 0],
    ['Max file size', 0],
  ]) {
    const row = limits.split('\\n').find(line => line.startsWith(name));
    const [soft, hard] = row.slice(name.length).trim().split(/\\s+/).map(Number);
    assert(soft <= cap && hard <= cap);
  }
`;

test('PDF workers confine canvas access and release bootstrap permissions on supported runtimes', async t => {
  const canvas = dirname(require.resolve('@napi-rs/canvas'));
  const fork = childProcess.fork;
  const calls = t.mock.method(childProcess, 'fork', (worker, args, options) => {
    assert(!options.execArgv.includes('--allow-fs-read=' + dirname(canvas)));
    assert(options.execArgv.includes('--no-global-search-paths'));
    assert(!options.execArgv.some(value => value.startsWith('--allow-fs-read=/proc')));
    assert(args.slice(1).includes(canvas));
    assert(args.slice(1).includes(worker));
    const limited = options.execPath === '/usr/bin/prlimit';
    const checks = limited ? checkPermissions + checkLimits : checkPermissions;
    return fork(worker, args, {
      ...options,
      execArgv: [...options.execArgv, ...(limited ? ['--allow-fs-read=/proc/self/limits'] : []),
        '--import=data:text/javascript,' + encodeURIComponent(checks)],
    });
  });
  const { processPdf } = require('../src/services/pdfProcess');
  assert.match(await processPdf(resume, undefined, 'skills'), /React/);
  assert.equal((await processPdf(resume, undefined, 'render')).length, 1);
  assert.equal(calls.mock.callCount(), 2);
});
