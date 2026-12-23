const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { EventEmitter } = require('node:events');
const { workerOptions, watchMemory } = require('../src/services/pdfWorkerLimits');

test('worker limits preserve the Node command and enforce Linux bounds where available', () => {
  const flags = ['--permission', '--disallow-code-generation-from-strings'];
  const options = workerOptions(flags, 6);
  if (process.platform === 'linux' && fs.existsSync('/usr/bin/prlimit') && fs.existsSync('/proc/self/limits')) {
    assert.equal(options.execPath, '/usr/bin/prlimit');
    assert.deepEqual(options.execArgv.slice(-4), ['--', process.execPath, ...flags]);
    assert(options.execArgv.includes('--core=0'));
    assert(options.execArgv.includes('--fsize=0'));
    assert(options.execArgv.some(flag => /^--cpu=[0-6]$/.test(flag)));
    assert(options.execArgv.some(flag => /^--nofile=\d+$/.test(flag) && Number(flag.slice(9)) <= 64));
  } else {
    assert.deepEqual(options, { execArgv: flags });
  }
});

test('native PDF memory checks stop an over-budget child and ignore late or unavailable samples', t => {
  const stop = t.mock.fn();
  const read = t.mock.method(fs, 'readFile', () => {});
  const start = () => {
    const child = Object.assign(new EventEmitter(), { pid: 123 });
    watchMemory(child, stop);
    return child;
  };
  const first = start();
  if (process.platform !== 'linux') {
    assert.equal(read.mock.callCount(), 0);
    return;
  }
  const over = 'VmHWM:\t 327681 kB\nVmRSS:\t 10000 kB\n';
  const [path, , complete] = read.mock.calls[0].arguments;
  assert.equal(path, '/proc/123/status');
  complete(null, over);
  assert.equal(stop.mock.callCount(), 1);
  first.emit('close');

  const second = start();
  second.emit('close');
  read.mock.calls[1].arguments[2](null, over);
  const third = start();
  read.mock.calls[2].arguments[2](new Error('process unavailable'));
  third.emit('close');
  const fourth = start();
  read.mock.calls[3].arguments[2](null, 'VmHWM:\t 327680 kB\n');
  fourth.emit('close');
  assert.equal(stop.mock.callCount(), 1);
});

test('a missed memory sample does not disable the next check or leave a timer after shutdown', t => {
  const child = Object.assign(new EventEmitter(), { pid: 123 });
  const read = t.mock.method(fs, 'readFile', () => {});
  const stop = t.mock.fn();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  watchMemory(child, stop);
  if (process.platform !== 'linux') {
    assert.equal(read.mock.callCount(), 0);
    return;
  }
  read.mock.calls[0].arguments[2](new Error('temporary read failure'));
  t.mock.timers.tick(50);
  read.mock.calls[1].arguments[2](null, 'Name:\tprlimit\n');
  t.mock.timers.tick(50);
  read.mock.calls[2].arguments[2](null, 'VmRSS:\t 327680 kB\n');
  assert.equal(stop.mock.callCount(), 0);
  t.mock.timers.tick(50);
  read.mock.calls[3].arguments[2](null, 'VmRSS:\t 327681 kB\n');
  assert.equal(stop.mock.callCount(), 1);
  t.mock.timers.tick(100);
  assert.equal(read.mock.callCount(), 4);
  child.emit('close');

  const finished = Object.assign(new EventEmitter(), { pid: 124 });
  watchMemory(finished, stop);
  read.mock.calls[4].arguments[2](null, 'VmHWM:\t 64000 kB\n');
  finished.emit('close');
  t.mock.timers.tick(100);
  assert.equal(read.mock.callCount(), 5);
});
