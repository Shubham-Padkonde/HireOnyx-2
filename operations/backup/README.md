# Independent encrypted backups

This optional Linux service complements the [daily Neon recovery points](../recovery/README.md). Installing the repository does not activate a timer. Keep it off until an authorized operator has a private host, an independently administered mount, key custody, retention rules and enough free transfer and storage. Do not install it on the API, a public CI runner or a shared development machine.

## What a successful run proves

The [runner](../../backend/src/db/independent-backup.js) takes a read-only repeatable-read snapshot, validates the live PDF inventory and passes the same snapshot to `pg_dump`. It uses the application’s private storage reader to fetch the corresponding sealed objects. A concurrent withdrawal can remove an object during the copy. A missing or mismatched object stops publication. Transient upload reservations and deletion tasks are in SQL, but only live PDFs are copied. A board with no applications still gets a database backup.

The process pipes a custom-format PostgreSQL dump and a separate object stream through OpenSSL CMS with AES-256-GCM and RSA-OAEP SHA-256. It checks a pinned public certificate, writes only ciphertext and the public certificate, then reads back the ciphertext before publishing a new generation by directory rename. It never decrypts a PDF. The private completion record contains the generation name, encrypted object file digest and document count. Protect that record separately against substitution. A successful run is a copy, **not an independent restore**.

The scope is the application's `public` schema, up to 256 MiB of encrypted database output, 200 live objects and 128 MiB of sealed PDF bytes per run. Allow at least 436 MiB per retained generation plus filesystem overhead and space for an in-progress copy. Legacy inline applications, excess counts or changed privileges block backup. Cluster roles, other schemas, application keys and provider settings require separate recovery records.

## Before activation

1. Use a dedicated non-login Linux user and group named `hireonyx-backup`. Install a reviewed revision and locked backend dependencies at `/opt/hireonyx` under separate ownership. Provide Node 24, OpenSSL 3 with CMS GCM support, matching PostgreSQL tools, the Linux CA bundle and systemd with encrypted credentials. Review the service binary paths and ensure the executable directories are trusted.
2. Mount an approved independent POSIX destination at `/srv/hireonyx-backups`, owned by the backup user with mode 0700. Require atomic rename, durable writes and protected history or immutable snapshots outside this account. The service checks the mount point. It cannot verify independence, provider costs or retention. Keep staging and production destinations, credentials and access lists separate.
3. Provision a dedicated direct Neon reader for the application database with schema usage and SELECT on all public tables and sequences. Grant no writes, schema creation, elevated memberships or owner rights. Review grants after migrations. Separately provision credentials for reading the source bucket. If the provider only offers wider branch access, isolate the source and have the operator explicitly review that risk before enabling.
4. Have a separate custodian provide a public X.509 encryption certificate for an RSA key of at least 3072 bits. Install only its public PEM at `/etc/hireonyx-backup/recipient.pem`. Verify its SHA-256 fingerprint independently. Keep the private key and the application's original PDF recovery key separately offline. Retain each key for the lifetime of its backups.
5. The root-owned `/etc/hireonyx-backup/operator.conf` accepts one assignment per line. Supply `BACKUP_SOURCE_BUCKET`, `BACKUP_SOURCE_ENDPOINT`, `BACKUP_SOURCE_REGION`, and `BACKUP_CERT_SHA256` (64 lowercase hexadecimal characters, no separators). Add `BACKUP_ENABLED=yes` only after the prerequisites are satisfied. Do not override the unit's destination or PATH.
6. Provision a systemd encrypted credential named `backup.json` at `/etc/credstore.encrypted/hireonyx-backup.cred` using private secret management. Its decrypted JSON must contain exactly three string fields, `BACKUP_DATABASE_URL`, `BACKUP_SOURCE_ACCESS_KEY_ID` and `BACKUP_SOURCE_SECRET_ACCESS_KEY`. Never put these in the environment file, terminal arguments, repository, tickets or chat.
7. Validate the [service](hireonyx-backup.service) and [timer](hireonyx-backup.timer) with `systemd-analyze verify`. Install the reviewed units privately. Test a single run and independent restore with fictional staging data first. After approval the operator can enable the timer with `systemctl enable --now hireonyx-backup.timer`. It runs daily from 22:20 UTC with up to ten minutes of jitter, and catches up after downtime. Use `systemctl disable --now hireonyx-backup.timer` to stop future triggers.

Trigger an operator alert on service failure or a missing receipt after 26 hours. A failed or interrupted run may leave a hidden `.partial` directory. Never treat it as complete. Keep earlier good generations. Review storage quotas and enforce approved automatic expiry at the destination. The runner does not delete earlier generations. Record the application revision, backup time, key rotation, last completed restore and actual recovery time privately.

## Restore rehearsal

Use a network-isolated target with workers, outgoing mail and sign-ins disabled. Recover the independent trusted receipt. Verify `objects.cms` against its SHA-256 before decrypting. Hold output in bounded memory until OpenSSL reports success. Never pipe unauthenticated streaming plaintext directly into SQL or storage.

- Decrypt each CMS file with the matching recipient certificate and offline private key. The [synthetic drill](../../backend/test/independent-backup.js) demonstrates the OpenSSL flags and success checks. It uses throwaway fixture material only.
- The first line of the UTF-8 object stream is JSON with `version` 1, `count` and `database_sha256`. Verify that digest against the encrypted `database.cms`. Require exactly the recorded number of subsequent lines. Each contains an application ID, job and seeker IDs, `resume_object_id`, `byte_count` and base64 `sealed` bytes.
- Restore the authenticated custom dump in a **new isolated empty** database prepared for creation of the public schema. Use `pg_restore --exit-on-error --no-owner --no-privileges`, then reapply reviewed role grants. Match each object to the restored live inventory. Validate length, original application binding and PDF bytes using the separately recovered document key. Restore only to new private storage.
- Follow the [recovery checklist](../../RESTORE.md) for withdrawals, revocations, session invalidation, notices, retention, access tests and final approval before reopening. No timer job performs a restore.

## Repeat the local test

Use an unprivileged account, free loopback port 56546 and the PostgreSQL tools on PATH. No provider credentials or database URL are used.

```sh
PATH="$(pg_config --bindir):$PATH" node --test --test-concurrency=1 backend/test/independent-backup.js backend/test/archive-backup.test.js
```
