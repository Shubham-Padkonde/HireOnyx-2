# PDF worker isolation

Use the combined release service only on a host that passes these checks. Run them in a Linux shell with the service image, unprivileged user, architecture, resource quotas and security policy that will handle uploads. A build runner can differ from the running service.

## Verify a host

1. Install the locked backend dependencies including the native canvas binding. Use a maintained Node 24 release with `process.permission.drop`, `--disable-sigusr1` and `--disable-wasm-trap-handler`. The Linux launcher requires x86-64 or arm64, a readable procfs including `Seccomp_filters`, system Python 3 at `/usr/bin/python3` with ctypes, and `libseccomp.so.2` with the listed syscall names. It runs without root or new privileges. Keep system libraries, Node, dependencies and the application read-only to workers.
2. From the checkout root run this command. It deliberately discards the inherited environment. No provider account, real document, database, email or storage is needed.

   ```sh
   env -i PDF_ISOLATION=strict "$(command -v node)" backend/scripts/check-pdf-isolation.js
   ```

3. Require exit 0. The probe checks the kernel limits in a fresh Node process after exec. The CLI then generates a fictional five-page document in memory with `backend/test/pdf-fixtures.js`, extracts text, renders the pages and renders that image-only PDF again. Keep this fixture helper available on the verification image. Record the commit, image digest, kernel, architecture, Node version, limits and result without secrets.
4. The combined public entry point `backend/serve-public.js` requires the strict profile and includes this check in its release preflight. At startup it enforces the same profile and verifies the kernel policy again. For a standalone API, set `PDF_ISOLATION=strict` **in the running service**. Omitting it there preserves the portable development and invited-staging profile. That profile alone is insufficient evidence for public intake.

A missing tool, an unsupported platform or an unverified kernel policy fails strict startup. A worker that fails before admission receives no upload. The API returns a temporary failure instead of retrying under a weaker profile. Stop deployment and select a compatible host if verification fails. Do not relax the limits to force a pass.

## What the profile enforces

- [The launcher](backend/src/services/pdfLinux.py) uses the system [libseccomp](https://github.com/seccomp/libseccomp) library. It installs an additional kernel filter before starting Node. It verifies the filter count and no-new-privileges state and tests denial of IPv4, IPv6 and Unix socket creation without opening a connection. The filter denies new sockets, network connection operations, asynchronous I/O rings and selected cross-process access. The existing local parent IPC channel remains available.
- The kernel filter rejects writable, create, truncate and temporary-file opens and blocks common file and directory mutations. It blocks `openat2` because the flags are supplied through a pointer. Every launch tests for permission denial on empty paths before starting Node. These probes touch no files. Native code retains read access subject to host policy, so filesystem isolation still needs a separate check.
- The process inherits hard and soft [Linux limits](https://man7.org/linux/man-pages/man2/getrlimit.2.html) capped at 6 seconds of CPU for text extraction or 12 for rendering, 64 file descriptors, zero core and regular-file growth, 768 MiB of data space and 1,536 MiB of virtual address space. Stricter inherited limits stay in force. V8 reserves a substantial virtual address range. These ceilings are **not** physical-memory quotas.
- Each upload retains its wall deadline, single concurrent PDF slot per API process, 128 MiB V8 old-space cap, 320 MiB sampled resident-memory cutoff and page, pixel and byte budgets. [The API](backend/src/services/pdfProcess.js) withholds bytes until the isolated preload acknowledges startup. Node receives only fixed worker settings and its IPC configuration. The worker drops bootstrap file reads and native-addon permission after loading dependencies.
- Keep the runtime check separate from unit tests. The latter include simulated launch and policy failures. Run `node --test backend/test/pdf-isolation.test.js` from the checkout root to reproduce them.

## What still needs host verification

[Node permissions](https://nodejs.org/api/permissions.html) constrain application behavior. Native code still shares the service account and host, and the [kernel filter](https://man7.org/linux/man-pages/man2/seccomp.2.html) is a denylist. Require evidence of protected host files, process isolation, host egress controls and a hard physical-memory limit. Verify representative five-page scans under the actual CPU and memory quota alongside API traffic. The synthetic sample cannot establish those properties. Prefer a separate constrained worker service if independent filesystem, network, memory and process boundaries cannot be enforced on the shared host. Keep real intake closed until the deployment meets the reviewed requirements.
