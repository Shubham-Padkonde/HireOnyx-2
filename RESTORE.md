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
- The test stores a generated key in a separate private directory and clears the original setting before backup. Startup fails without a key. The restored service loads the separate copy in the public deployment's base64 format.
- Restoring the database alone leaves the PDF unavailable. Verification also rejects a wrong key and a damaged object of the correct length. Downloading the damaged object returns only a generic error. An `Unhandled API error GET /:id/resume` log entry is expected during that check.
- After both intact encrypted objects are restored to a fresh simulated bucket, the pending deletion removes only the withdrawn copy. The candidate and authorized recruiter receive the exact bytes of the surviving sample PDF. An unrelated account receives no document.
- A new withdrawal immediately ends access. Cleanup removes the active bucket copy, database reference and queued notices. The test removes the temporary files after shutdown.

## Rehearse an encrypted object copy on Neon

The [storage drill](backend/src/db/drill-restore.js) runs separately from the API. Use it to test two private storage locations and key recovery **before** relying on them for backups. It needs no database access. The script accepts no document or object path, starts no workers and never deletes anything. It only writes a generated fictional PDF, encrypted by the same code used for applications.

1. Check available free capacity first. Use two isolated Neon branches without any real records or other buckets. Prefer separate empty projects. Do not branch from an existing customer database. Create private buckets named exactly `hireonyx-drill-source` and `hireonyx-drill-backup`, one per branch. Check their privacy and credential scopes in the provider console. The command cannot verify those settings.
2. Install dependencies from the repository root with `npm ci --prefix backend`. Use a clean private shell without application, database, staging or AWS settings. Keep shell tracing disabled. The drill does not load a project `.env` file. Never put credentials in command arguments, version control or logs.
3. Create a random UUID v4 in lowercase for `DRILL_ID` and a **new drill-only key** of 32 random bytes encoded as standard base64 for `DRILL_KEY_BASE64`. Keep the ID and a separate protected recovery copy of the key. Use the same UUID for both phases of a single drill. Use new values for each new drill.
4. Inject the following settings privately. For each prefix, append each suffix individually. For example, `DRILL_SOURCE_ENDPOINT` is the [branch storage endpoint](LAUNCH.md#private-neon-object-storage-for-staging). Use a separate short-lived credential on each branch.

| Phase | Prefix | Suffixes | Access |
| --- | --- | --- | --- |
| Copy | `DRILL_SOURCE_` | `ENDPOINT`, `REGION`, `ACCESS_KEY_ID`, `SECRET_ACCESS_KEY` | Source read and write |
| Copy | `DRILL_BACKUP_` | Same four suffixes | Backup read and write |
| Verify | `DRILL_RECOVERED_` | Same four suffixes | Backup read only, with a fresh credential |

Run the copy phase in the first session.

```sh
NODE_ENV=recovery node backend/src/db/drill-restore.js copy
```

The command checks for distinct branches and credentials, requests write-once uploads, reads the encrypted sample back from the source and checks every byte before copying it. It then authenticates and compares the backup. Exit 0 with `{"phase":"copy","verified":1}` means these steps passed. End that session and revoke the two write credentials.

In a **fresh session**, supply the same `DRILL_ID`, the backup reader settings from the final row, and `DRILL_RECOVERED_KEY_BASE64` from the separate recovery copy. Keep the source settings, write credentials and original key variable unset. Use the same code revision.

```sh
NODE_ENV=recovery node backend/src/db/drill-restore.js verify
```

Exit 0 with `{"phase":"verify","verified":1}` means the reader retrieved and authenticated the encrypted object and recovered the exact expected PDF. An error in either phase stops the drill. Inspect the two isolated locations before retrying with a new ID. A failed write may have reached storage. The synthetic object path in each bucket is `resumes/v1/<DRILL_ID>`. Revoke the reader credential and retire the two samples and drill key under the agreed cleanup policy. Record only the revision, dates, elapsed time and result.

The drill proves recovery of one synthetic sample when both commands pass against hosted storage. It cannot prove independent custody of the key, scheduled replication, database point-in-time recovery or protection of existing applications. The automated tests simulate storage requests and require no credentials.

## Hosted rehearsal on 22 December 2026

An expiring Neon branch restored the public beta database to 10:33:28 UTC. A read-only inventory on the copy found 21 public relations and no application documents to reconcile. The API role retained read access to jobs and lacked permission to truncate jobs or create objects in the public schema. No service was pointed at the copy.

The private bucket on the copy was empty. A separately generated 636-byte fictional PDF was encrypted with a temporary test key, uploaded on that branch and exported. All 665 encrypted bytes matched. Decryption in a separate process recovered the exact original PDF. The temporary key was discarded. No production key or candidate document was used.

This establishes a database restore point and one private object round trip. The file was created **after** the restore point. Neon would not branch the expiring copy, so this run does not establish historical file recovery, independent backup storage or recovery of a live key. Repeat the two-location drill above with separately held recovery material before relying on it.

## What remains for a hosted release

The PostgreSQL tests use synthetic data, an in-memory bucket and a separate temporary key file on the same machine. They cannot verify a Neon restore point, external object copies, operator access to an escrowed key, aging of historical backups or production recovery time.

1. Rehearse a separate provider restore with approved data and isolated credentials under the [release checklist](LAUNCH.md#3-apply-database-changes-and-grant-access). Keep intake, outbound mail and cleanup workers disabled while reconciling.
2. Match restored object IDs and encrypted sizes to database references. Recover the corresponding key from separate protected storage. Check an authorized sample, unavailability to another account and queued deletions. Reconcile withdrawals, revoked access and delivery outcomes recorded after the restore point before reopening access. A stale snapshot can otherwise revive withdrawn records or resend old notices.
3. Record the restore point, elapsed recovery time, missing or mismatched object count and outstanding actions. Withhold release if the key, authoritative access history or reconcilable object copies are unavailable. Keep identifiers, URLs, PDF contents and keys out of the review record. Dispose of temporary restored copies under the agreed retention policy.

## Check a restored demo

Use the [operator command](backend/src/db/check-restore.js) **after** restoring a database and its private objects to isolated targets. It does not create backups or restore them. Keep writers stopped. Verify the database and bucket destinations independently before running it. The command cannot tell a restored copy from the active service.

1. Record the expected live PDF count at backup time. The check accepts 1–20 applications, each linked to one live object, up to 32 MiB of encrypted files in total. A missing reference, an orphaned live row or a legacy inline submission stops verification.
2. Install backend dependencies before loading secrets. In a private operator environment, unset `ADMIN_DATABASE_URL` and inject a direct read-only `DATABASE_URL` for the restored database, the restored bucket's [storage settings](LAUNCH.md#private-neon-object-storage-for-staging) and the original key from separate protected storage. Use either `RESUME_ENCRYPTION_KEY` (hex) or `RESUME_KEY_BASE64` (standard base64 from the single-service deployment). Never supply both. Use read-only storage access. The Node command does not load a project `.env` file or accept PostgreSQL service aliases.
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
