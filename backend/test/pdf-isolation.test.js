const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const childProcess = require('node:child_process');
const { join } = require('node:path');
const { resume } = require('./pdf-fixtures');

const cli = join(__dirname, '../scripts/check-pdf-isolation.js');
const launcher = join(__dirname, '../src/services/pdfLinux.py');
const control = require.resolve('../src/services/pdfWorkerLimits');
const guard = require.resolve('../src/services/pdfGuard');
const status = [
  'NoNewPrivs:   1',
  'Seccomp:  2',
  'Max cpu time              6    6 seconds',
  'Max open files            64   64 files',
  'Max core file size        0    0 bytes',
  'Max file size             0    0 bytes',
  'Max data size             805306368 805306368 bytes',
  'Max address space         1610612736 1610612736 bytes',
].join('\n');

function isolated(t) {
  const env = process.env;
  process.env = { PDF_ISOLATION: 'strict', DATABASE_URL: 'synthetic', NODE_OPTIONS: 'synthetic' };
  t.after(() => {
    process.env = env;
    delete require.cache[control];
    delete require.cache[require.resolve('../src/services/pdfProcess')];
  });
}

test('the PDF operator check refuses an unset, empty or unknown isolation setting', () => {
  for (const env of [{}, { PDF_ISOLATION: '' }, { PDF_ISOLATION: 'permissive' }]) {
    const result = childProcess.spawnSync(process.execPath, [cli], { env, encoding: 'utf8' });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /failed at strict Linux worker policy/);
    assert.equal(result.stdout, '');
  }
  assert.equal(childProcess.spawnSync(process.execPath, [guard], { env: {} }).status, 78);
});

test('strict startup rejects missing tools, missing kernel policy or relaxed resource limits', t => {
  isolated(t);
  const spawn = t.mock.method(childProcess, 'spawnSync', () => ({ status: null, error: new Error() }));
  if (process.platform !== 'linux') {
    assert.throws(() => require(control), /Unsupported PDF host/);
    assert.equal(spawn.mock.callCount(), 0);
    return;
  }
  assert.throws(() => require(control), /isolation failed/);
  // The launcher exits 78 when any write or network denial probe fails.
  // Even an otherwise valid resource report must not admit that worker.
  spawn.mock.mockImplementation(() => ({ status: 78, stdout: status }));
  assert.throws(() => require(control), /isolation failed/);
  for (const stdout of ['', status.replace('Seccomp:  2', 'Seccomp:  0'),
    status.replace('NoNewPrivs:   1', 'NoNewPrivs:   0'),
    status.replace('64   64', '64   unlimited'), status.replaceAll('805306368', '805306369'),
    status.replaceAll('1610612736', '1610612737'), status.replace('6    6', '7    7')]) {
    spawn.mock.mockImplementation(() => ({ status: 0, stdout }));
    assert.throws(() => require(control), /isolation failed/);
  }
});

test('only a verified isolated worker receives bytes and failed launch never retries outside it', async t => {
  isolated(t);
  const probe = t.mock.method(childProcess, 'spawnSync', () => ({ status: 0, stdout: status }));
  if (process.platform !== 'linux') {
    assert.throws(() => require(control), /Unsupported PDF host/);
    return;
  }
  const launched = [];
  const fork = t.mock.method(childProcess, 'fork', (file, args, options) => {
    const child = Object.assign(new EventEmitter(), { send: t.mock.fn(), kill: t.mock.fn() });
    launched.push({ child, options });
    return child;
  });
  const { processPdf } = require('../src/services/pdfProcess');
  assert.equal(probe.mock.callCount(), 1);
  assert.equal(probe.mock.calls[0].arguments[2].env.DATABASE_URL, undefined);
  const denied = processPdf(resume, undefined, 'render');
  const { child, options } = launched[0];
  assert.equal(options.execPath, '/usr/bin/python3');
  assert.deepEqual(options.execArgv.slice(0, 5), ['-I', '-S', launcher, '12', process.execPath]);
  assert(options.execArgv.includes('--permission'));
  assert(options.execArgv.includes('--require=' + guard));
  assert(options.execArgv.every(option => !option.includes('/proc/')));
  assert.equal(options.env.DATABASE_URL, undefined);
  assert.equal(options.env.NODE_OPTIONS, undefined);
  assert.equal(options.timeout, 12000);
  assert.equal(child.send.mock.callCount(), 0);
  child.emit('message', { pages: [] });
  assert.equal(child.kill.mock.callCount(), 1);
  child.emit('close', 78);
  await assert.rejects(denied, { code: 'isolation' });
  assert.equal(child.send.mock.callCount(), 0);
  assert.equal(fork.mock.callCount(), 1);

  const failed = processPdf(resume, undefined, 'skills');
  launched[1].child.emit('close', 78);
  await assert.rejects(failed, { code: 'isolation' });
  assert.equal(launched[1].child.send.mock.callCount(), 0);
  assert.equal(fork.mock.callCount(), 2);

  const success = processPdf(resume, undefined, 'skills');
  const parser = launched[2].child;
  assert.equal(launched[2].options.execArgv[3], '6');
  assert.equal(launched[2].options.timeout, 6000);
  assert.equal(parser.send.mock.callCount(), 0);
  parser.emit('message', 'pdf-isolated-v1');
  assert.equal(parser.send.mock.callCount(), 1);
  assert.equal(parser.send.mock.calls[0].arguments[0], resume);
  parser.emit('message', { text: 'React' });
  parser.emit('close', 0);
  assert.equal(await success, 'React');
  fork.mock.mockImplementation(() => { throw new Error('private launcher diagnostics'); });
  await assert.rejects(processPdf(resume, undefined, 'skills'), { code: 'isolation' });
  assert.equal(fork.mock.callCount(), 4);
});

test('an unavailable PDF isolation service returns 503 and clears the upload', async t => {
  const { once } = require('node:events');
  const { applicationForm } = require('./pdf-fixtures');
  const { ResumeError } = require('../src/services/resumeParserService');
  const { pdfUpload } = require('../src/middleware/pdfUpload');
  const app = require('express')();
  let bytes;
  app.post('/test', pdfUpload(req => {
    bytes = req.file.buffer;
    throw new ResumeError('isolation');
  }));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => server.close());
  await once(server, 'listening');
  const response = await fetch('http://127.0.0.1:' + server.address().port + '/test',
    { method: 'POST', body: applicationForm({}) });
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), { success: false, error: 'PDF processing is temporarily unavailable. Please try again later.' });
  assert.equal(bytes.length, resume.length);
  assert(bytes.every(value => value === 0));
});
