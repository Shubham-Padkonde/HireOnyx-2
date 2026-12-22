# Recovery rehearsal

Run [the standalone test](backend/test/restore.js) from the repository root with Node 24, installed backend dependencies and PostgreSQL server tools on the same machine. Use a non-root operating system account, a free loopback port 56546 and a private temporary directory. Put binaries from one PostgreSQL installation on `PATH`. No HireOnyx account, provider key or connection string is needed.

```sh
npm ci --prefix backend
export PATH="$(pg_config --bindir):$PATH"
node --test backend/test/restore.js
RESTORE_FORMAT=custom node --test backend/test/restore.js
```

The first command that runs the test uses a [full cluster copy](https://www.postgresql.org/docs/current/backup-file.html) after a clean shutdown. Both drills need `initdb`, `postgres`, `pg_ctl` and `psql`. Each also exercises the reviewer provisioning command in a separate disposable cluster. The second run uses a [custom SQL archive](https://www.postgresql.org/docs/current/backup-dump.html) and also requires matching `pg_dump` and `pg_restore` binaries. An installation with no `pg_config` can use its PostgreSQL binary directory directly.

## What a passing test establishes

- The test starts a disposable local database and writes fictional accounts, a reviewed job and two encrypted PDF objects for successive applications. The applicant withdrew the first application before cleanup completed.
- A new database directory replaces the stopped source. The test reapplies the schema and runtime grants as owner, verifies the restricted API login and opens a loopback HTTP server. No mail worker runs.
- Restoring the database alone leaves the PDF unavailable. After the separate encrypted objects are restored to a fresh simulated bucket, the pending deletion removes only the withdrawn copy. The candidate and authorized recruiter receive the exact bytes of the surviving sample PDF. An unrelated account receives no document.
- A new withdrawal immediately ends access. Cleanup removes the active bucket copy, database reference and queued notices. The test uses a generated key held outside the snapshots and removes the temporary files after shutdown.

## What remains for a hosted release

The test uses synthetic data, a local memory bucket and an in-process encryption key. It cannot verify a Neon restore point, external object copies, operator access to an escrowed key, aging of historical backups or production recovery time.

1. Rehearse a separate provider restore with approved data and isolated credentials under the [release checklist](LAUNCH.md#3-apply-database-changes-and-grant-access). Keep intake, outbound mail and cleanup workers disabled while reconciling.
2. Match restored object IDs and encrypted sizes to database references. Recover the corresponding key from separate protected storage. Check an authorized sample, unavailability to another account and queued deletions. Reconcile withdrawals, revoked access and delivery outcomes recorded after the restore point before reopening access. A stale snapshot can otherwise revive withdrawn records or resend old notices.
3. Record the restore point, elapsed recovery time, missing or mismatched object count and outstanding actions. Withhold release if the key, authoritative access history or reconcilable object copies are unavailable. Keep identifiers, URLs, PDF contents and keys out of the review record. Dispose of temporary restored copies under the agreed retention policy.

## Check a restored demo

Use the [operator command](backend/src/db/check-restore.js) **after** restoring a database and its private objects to isolated targets. It does not create backups or restore them. Keep writers stopped. Verify the database and bucket destinations independently before running it. The command cannot tell a restored copy from the active service.

1. Record the expected live PDF count at backup time. The check accepts 1–20 applications, each linked to one live object, up to 32 MiB of encrypted files in total. A missing reference, an orphaned live row or a legacy inline submission stops verification.
2. Install backend dependencies before loading secrets. In a private operator environment, unset `ADMIN_DATABASE_URL` and inject a direct read-only `DATABASE_URL` for the restored database, the restored bucket's [storage settings](LAUNCH.md#private-neon-object-storage-for-staging) and the original `RESUME_ENCRYPTION_KEY` from separate protected storage. Use read-only storage access. The Node command does not load a project `.env` file or accept PostgreSQL service aliases.
3. From the repository root, replace the example count of two with the recorded count. Keep secrets out of command arguments, logs and CI.

```sh
NODE_ENV=recovery EXPECTED_RESTORE_PDFS=2 npm run --silent check:restore --prefix backend
```

The command reads each referenced object, checks its encrypted length, authenticates it against the application, job and candidate, then checks the decrypted PDF header in memory. It writes no files or database rows and sends no email. Exit 0 means all expected files verified. Exit 1 reports one or more failed reads or checks. Both print only `expected`, `verified` and `failed` counts. Exit 2 means setup, inventory or verification could not complete. End the private session after use.

This check does not enumerate unreferenced bucket contents, validate page rendering, test user authorization or reconcile later withdrawals. Complete those checks separately before reopening access.

## Optional local read performance check

Run `node --test backend/test/load.js` separately after the restore test, with the same local PostgreSQL binary path. The two tests use the same loopback port. To run them together, use `node --test --test-concurrency=1 backend/test/restore.js backend/test/load.js`.

The [bounded smoke test](backend/test/load.js) seeds 1,200 fictional approved jobs for one recruiter. It warms up with three requests, then measures 96 reads with one client and 96 with eight concurrent clients. Each group covers 32 regular pages, 32 filtered pages and 32 job details. Every response must have the expected HTTP status and content, including exact pagination and the current revision on detail pages.

The output reports local throughput and the median and 95th percentile through JSON parsing. There are no latency pass thresholds. Synthetic reads on a single machine exclude service wake-up, browser rendering, external network latency, writes, large PDF processing and sustained production traffic.
