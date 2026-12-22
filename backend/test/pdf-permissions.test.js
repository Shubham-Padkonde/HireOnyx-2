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

test('PDF workers confine canvas access and release bootstrap permissions on supported runtimes', async t => {
  const canvas = dirname(require.resolve('@napi-rs/canvas'));
  const fork = childProcess.fork;
  const calls = t.mock.method(childProcess, 'fork', (worker, args, options) => {
    assert(!options.execArgv.includes('--allow-fs-read=' + dirname(canvas)));
    assert(args.slice(1).includes(canvas));
    assert(args.slice(1).includes(worker));
    return fork(worker, args, {
      ...options,
      execArgv: [...options.execArgv, '--import=data:text/javascript,' + encodeURIComponent(checkPermissions)],
    });
  });
  const { processPdf } = require('../src/services/pdfProcess');
  assert.match(await processPdf(resume, undefined, 'skills'), /React/);
  assert.equal((await processPdf(resume, undefined, 'render')).length, 1);
  assert.equal(calls.mock.callCount(), 2);
});
