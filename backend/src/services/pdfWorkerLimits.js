const fs = require('node:fs');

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

// prlimit execs Node in place: the IPC channel, PID and cancellation semantics
// stay the same. Never retry unsandboxed after a failed worker launch.
function workerOptions(execArgv, seconds) {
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

module.exports = { workerOptions, watchMemory };
