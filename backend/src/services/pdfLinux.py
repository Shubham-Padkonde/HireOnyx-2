"""Apply unprivileged per-process limits before replacing this process with Node.

Called by the API with a closed environment and a Node IPC descriptor. No PDF
data, executable path or policy is derived from the uploaded document. Use the
system libseccomp for syscall numbers, architecture checks and filter generation.
"""
import ctypes as c
import errno
import os
import resource
import socket
import sys


def cap(kind, ceiling):
    # Retain stricter inherited soft AND hard ceilings.
    low, high = resource.getrlimit(kind)
    value = min(x for x in (low, high, ceiling) if x != resource.RLIM_INFINITY)
    resource.setrlimit(kind, (value, value))
    if resource.getrlimit(kind) != (value, value):
        raise RuntimeError()


def status():
    with open("/proc/self/status", encoding="ascii") as f:
        return {k: int(v) for k, v in (line.split(":", 1) for line in f if ":" in line)
                if k in ("NoNewPrivs", "Seccomp", "Seccomp_filters")}


class ArgCompare(c.Structure):
    """The public struct scmp_arg_cmp from libseccomp."""
    _fields_ = [("arg", c.c_uint), ("op", c.c_int),
                ("datum_a", c.c_uint64), ("datum_b", c.c_uint64)]


def restrict_worker():
    # Fixed libseccomp API, no architecture-specific syscall numbers or raw BPF.
    lib = c.CDLL("libseccomp.so.2")
    lib.seccomp_init.argtypes = [c.c_uint32]
    lib.seccomp_init.restype = c.c_void_p
    lib.seccomp_syscall_resolve_name.argtypes = [c.c_char_p]
    lib.seccomp_rule_add_array.argtypes = [c.c_void_p, c.c_uint32, c.c_int,
                                          c.c_uint, c.POINTER(ArgCompare)]
    lib.seccomp_load.argtypes = [c.c_void_p]
    lib.seccomp_release.argtypes = [c.c_void_p]
    lib.seccomp_release.restype = None
    before = status()["Seccomp_filters"]
    allow = 0x7FFF0000  # SCMP_ACT_ALLOW
    deny = 0x00050000 | errno.EACCES  # SCMP_ACT_ERRNO(EACCES)
    context = lib.seccomp_init(allow)
    if not context:
        raise RuntimeError()

    def block(name, condition=None):
        number = lib.seccomp_syscall_resolve_name(name)
        arg = c.byref(condition) if condition is not None else None
        if number < 0 or lib.seccomp_rule_add_array(context, deny, number, int(arg is not None), arg):
            raise RuntimeError()

    try:
        # No new sockets, listeners, external connections or async I/O rings.
        # Node's existing IPC channel still uses ordinary read/write.
        for name in (b"socket", b"socketpair", b"connect", b"bind", b"listen",
                     b"accept", b"accept4", b"sendto", b"sendmsg", b"sendmmsg",
                     b"io_uring_setup", b"io_uring_enter", b"io_uring_register",
                     b"ptrace", b"process_vm_readv", b"process_vm_writev", b"pidfd_getfd"):
            block(name)

        # Keep loader and font reads, and writes to the inherited IPC channel.
        # A zero file-size limit alone cannot prevent creation or truncation.
        # openat2 passes flags indirectly, so deny that entry point entirely.
        opens = [(b"openat", 2)]
        if os.uname().machine == "x86_64":
            opens.append((b"open", 1))
            for name in (b"creat", b"mkdir", b"rmdir", b"link", b"unlink", b"rename",
                         b"symlink", b"mknod", b"chmod", b"chown", b"lchown",
                         b"utime", b"utimes", b"futimesat"):
                block(name)
        masked_eq = 7  # SCMP_CMP_MASKED_EQ
        for name, index in opens:
            for flag in (os.O_WRONLY, os.O_RDWR, os.O_CREAT, os.O_TRUNC, os.O_TMPFILE):
                block(name, ArgCompare(index, masked_eq, flag, flag))
        for name in (b"openat2", b"truncate", b"ftruncate", b"fallocate", b"mkdirat",
                     b"linkat", b"unlinkat", b"renameat", b"renameat2", b"symlinkat",
                     b"mknodat", b"fchmod", b"fchmodat", b"fchown", b"fchownat",
                     b"utimensat", b"setxattr", b"lsetxattr", b"fsetxattr",
                     b"removexattr", b"lremovexattr", b"fremovexattr"):
            block(name)
        if lib.seccomp_load(context):
            raise RuntimeError()
    finally:
        lib.seccomp_release(context)

    current = status()
    if (current["Seccomp"] != 2 or current["NoNewPrivs"] != 1
            or current["Seccomp_filters"] <= before):
        raise RuntimeError()
    # An empty path cannot modify a file, even if the filter is missing.
    # The kernel would ordinarily return ENOENT for each of these operations.
    for operation, args in ((os.open, ("", os.O_WRONLY)), (os.open, ("", os.O_RDWR)),
                            (os.open, ("", os.O_CREAT)), (os.open, ("", os.O_TRUNC)),
                            (os.truncate, ("", 0)), (os.unlink, ("",)), (os.mkdir, ("",))):
        try:
            operation(*args)
        except OSError as denied:
            if denied.errno == errno.EACCES:
                continue
        raise RuntimeError()
    # Never address or contact any host.
    for family, kind in ((socket.AF_INET, socket.SOCK_STREAM),
                         (socket.AF_INET6, socket.SOCK_DGRAM),
                         (socket.AF_UNIX, socket.SOCK_STREAM)):
        try:
            socket.socket(family, kind).close()
        except OSError as denied:
            if denied.errno == errno.EACCES:
                continue
        raise RuntimeError()


def main():
    if (os.geteuid() == 0 or os.uname().machine not in ("x86_64", "aarch64")
            or sys.argv[1] not in ("6", "12") or not os.path.isabs(sys.argv[2])):
        raise RuntimeError()
    cap(resource.RLIMIT_CORE, 0)
    cap(resource.RLIMIT_FSIZE, 0)
    cap(resource.RLIMIT_NOFILE, 64)
    cap(resource.RLIMIT_CPU, int(sys.argv[1]))
    cap(resource.RLIMIT_DATA, 768 * 1024 * 1024)
    cap(resource.RLIMIT_AS, 1536 * 1024 * 1024)
    restrict_worker()
    # Exec in place. The same PID, IPC, kernel filter and limits survive.
    os.execv(sys.argv[2], sys.argv[2:])


if __name__ == "__main__":
    try:
        main()
    except Exception:
        sys.exit(78)  # Configuration failure. Never print paths or input.
