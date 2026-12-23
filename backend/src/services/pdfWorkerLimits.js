const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const { join } = require('node:path');

const PRLIMIT = '/usr/bin/prlimit';
const MAX_RSS_KIB = 320 * 1024;

// Keep stricter host ceilings. If util-linux or procfs isn't installed, the
// portable Node permission, heap, pixel and deadline limits still apply.
function linuxLimits() {
  if (process.platform !== 'linux') return null;
  try {
    fs.accessSync(PRLIMIT, fs.constants.X_OK);
    const limits = fs.readFileSync('/proc/self/limits', 'utf8');
    const soft = pattern => {
      const value = limits.match(pattern)?.[1];
      return value === 'unlimited' ? Infinity : Number(value);
    };
    const cpu = soft(/^Max cpu time\s+(\S+)/m);
    const files = soft(/^Max open files\s+(\S+)/m);
    if (cpu >= 0 && files >= 0) return { cpu, files };
  } catch { /* The host does not expose Linux process limits. */ }
  return null;
}

const limits = linuxLimits();
const profile = process.env.PDF_ISOLATION;
const strict = profile === 'strict';
if (profile !== undefined && !strict) throw new Error('Use PDF_ISOLATION=strict or omit this setting.');

// Python runs without user/site imports and execs Node in place. No inherited
// provider environment, shell, upload paths or user-controlled options.
function strictOptions(flags, seconds) {
  if (process.platform !== 'linux' || ![6, 12].includes(seconds)) throw new Error('Unsupported PDF host or mode.');
  const guard = join(__dirname, 'pdfGuard.js');
  return {
    execPath: '/usr/bin/python3',
    execArgv: ['-I', '-S', join(__dirname, 'pdfLinux.py'), String(seconds), process.execPath,
      '--disable-wasm-trap-handler', '--v8-pool-size=1', '--require=' + guard, '--allow-fs-read=' + guard, ...flags],
    // Bound native thread pools and allocator arenas on high-core servers.
    env: { DISABLE_SYSTEM_FONTS_LOAD: '1', UV_THREADPOOL_SIZE: '2', MALLOC_ARENA_MAX: '2',
      RAYON_NUM_THREADS: '2', TOKIO_WORKER_THREADS: '2' },
  };
}

function checkStrictHost() {
  if (!strict) throw new Error('Enable the strict PDF profile before checking isolation.');
  // Verify limits again AFTER exec. Only this document-free probe can read
  // procfs. The real workers receive no extra filesystem grants.
  const probe = strictOptions(['--permission', '--allow-addons', '--disable-sigusr1',
    '--allow-fs-read=/proc/self/limits', '--allow-fs-read=/proc/self/status',
    '-e', "const fs=require('node:fs');for (const name of ['limits','status'])" +
      "process.stdout.write(fs.readFileSync('/proc/self/'+name))"], 6);
  const result = spawnSync(probe.execPath, probe.execArgv, {
    env: probe.env, stdio: ['ignore', 'pipe', 'ignore'], encoding: 'utf8', timeout: 5000, killSignal: 'SIGKILL',
  });
  const fail = () => { throw new Error('Strict PDF isolation failed. See PDF-ISOLATION.md.'); };
  if (result.status !== 0 || !/^NoNewPrivs:\s+1$/m.test(result.stdout) ||
      !/^Seccomp:\s+2$/m.test(result.stdout)) fail();
  for (const [label, max] of [
    ['Max cpu time', 6], ['Max open files', 64], ['Max core file size', 0],
    ['Max file size', 0], ['Max data size', 768 * 1024 * 1024], ['Max address space', 1536 * 1024 * 1024],
  ]) {
    const row = result.stdout.split('\n').find(line => line.startsWith(label));
    const [soft, hard] = row?.slice(label.length).trim().split(/\s+/).map(Number) ?? [];
    if (!(soft >= 0 && soft <= hard && hard <= max)) fail();
  }
}

// The API imports this module during startup, before admitting requests.
// The launcher applies and verifies the policy again for every single file.
if (strict) checkStrictHost();

// prlimit execs Node in place: the IPC channel, PID and cancellation semantics
// stay the same. Never retry unsandboxed after a failed worker launch.
function workerOptions(execArgv, seconds) {
  if (strict) return strictOptions(execArgv, seconds);
  if (!limits) return { execArgv };
  return {
    execPath: PRLIMIT,
    execArgv: ['--core=0', '--fsize=0', '--nofile=' + Math.min(64, limits.files),
      '--cpu=' + Math.min(seconds, limits.cpu), '--', process.execPath, ...execArgv],
  };
}

// Native canvas allocations sit outside the JS heap. Check the high-water
// mark from the parent even if the renderer is blocked in a native call.
// Sampling cannot replace an OS memory limit or prevent a sudden OOM.
function watchMemory(child, stop) {
  if (process.platform !== 'linux' || !Number.isSafeInteger(child.pid) || child.pid <= 0) return;
  const path = '/proc/' + child.pid + '/status';
  let closed = false;
  let timer;
  child.once('close', () => {
    closed = true;
    clearTimeout(timer);
  });
  function sample() {
    fs.readFile(path, 'utf8', (error, status) => {
      if (closed) return;
      // A short read during exec or a temporary I/O error must not disable
      // monitoring for the rest of the job. Fall back to current RSS when
      // the kernel omits the high-water mark.
      if (!error) {
        const peak = status.match(/^VmHWM:\s+(\d+) kB$/m) ?? status.match(/^VmRSS:\s+(\d+) kB$/m);
        if (peak && Number(peak[1]) > MAX_RSS_KIB) return stop();
      }
      timer = setTimeout(sample, 50);
      timer.unref();
    });
  }
  sample();
}

module.exports = { workerOptions, watchMemory, strict };
