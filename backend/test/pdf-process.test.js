const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { dirname, join } = require('node:path');
const { resume } = require('./pdf-fixtures');

test('worker setup limits access, holds the slot through an IPC failure and rejects unknown responses', async t => {
  const child = new EventEmitter();
  const kill = t.mock.fn();
  const fork = t.mock.method(require('node:child_process'), 'fork', () => {
    child.kill = kill;
    child.send = () => { throw new Error('IPC closed'); };
    return child;
  });
  const { processPdf } = require('../src/services/pdfProcess');
  await assert.rejects(processPdf(resume, undefined, 'unsupported'), { code: 'invalid' });
  assert.equal(fork.mock.callCount(), 0);
  const pending = processPdf(resume, undefined, 'skills');
  assert.deepEqual(kill.mock.calls[0].arguments, ['SIGKILL']);
  await assert.rejects(processPdf(resume, undefined, 'render'), { code: 'busy' });
  child.emit('close', null);
  await assert.rejects(pending, { code: 'invalid' });
  const options = fork.mock.calls[0].arguments[2];
  const [mode, ...bootstrap] = fork.mock.calls[0].arguments[1];
  assert.equal(mode, 'skills');
  const manifest = bootstrap.find(path => path.endsWith(join('pdf-parse', 'package.json')));
  assert(manifest);
  assert(bootstrap.includes(require.resolve('pdf-parse')));
  assert(options.execArgv.includes('--allow-fs-read=' + manifest));
  assert(!options.execArgv.includes('--allow-fs-read=' + dirname(manifest)));
  assert.deepEqual(options.env, { DISABLE_SYSTEM_FONTS_LOAD: '1' });
  assert.deepEqual(options.stdio, ['ignore', 'ignore', 'ignore', 'ipc']);
  assert(options.execArgv.includes('--permission'));
  assert(!options.execArgv.includes('--allow-fs-read=' + dirname(require.resolve('pdf-parse'))));
  assert(!options.execArgv.includes('--allow-fs-read=' + dirname(require.resolve('pdfjs-dist/package.json'))));
  fork.mock.mockImplementation(() => {
    const parser = new EventEmitter();
    parser.send = () => {
      parser.emit('message', { error: 'private diagnostics' });
      parser.emit('close', 0);
    };
    return parser;
  });
  await assert.rejects(processPdf(resume, undefined, 'skills'), { code: 'invalid' });
  for (const mode of ['skills', 'render']) {
    const stopped = new EventEmitter();
    stopped.send = () => stopped.emit('close', null, 'SIGKILL');
    fork.mock.mockImplementation(() => stopped);
    const attempts = fork.mock.callCount();
    await assert.rejects(processPdf(resume, undefined, mode), { code: 'isolation' });
    assert.equal(fork.mock.callCount(), attempts + 1);
  }
});
