# PostgreSQL regression check

From the repository root, use Node 24 and matching PostgreSQL 17 server, client and contrib packages. The user running the test must be able to run `initdb` as a non-root user. Put `initdb`, `pg_ctl` and `pg_amcheck` on PATH. The PostgreSQL installation must include the `amcheck` extension.

```sh
npm ci --prefix backend
PATH="$(pg_config --bindir):$PATH" node --test backend/test/db-quality.js
```

The [test](../backend/test/db-quality.js) ignores inherited connection settings. It starts a disposable database on a random loopback port with fresh credentials and removes it after shutdown. No provider keys, Neon project or hosted database are needed.

## What the test measures

- Two recruiters use the same company name. Verify one, check the other still needs approval, and then approve 257 synthetic jobs across both accounts.
- Save the same job twice using the candidate handler. Reapply the schema and grants with data present. Check runtime permissions, public counts and saved results.
- Exercise the real listing query with a Bangalore alias, pay threshold and highest-pay ordering. The public response must omit personal saved status.
- Change the pay, reapprove the job, pause it, reopen it, then expire and renew the company verification. Check public and saved results at each step. After revocation and company reapproval, only the other recruiter's job may remain visible.
- Run the database integrity check after these writes. The test fails on a nonzero command exit or an incorrect business result.

## Tool choice

[PostgreSQL](https://github.com/postgres/postgres) supplies both tools used here. [pg_amcheck](https://www.postgresql.org/docs/17/app-pgamcheck.html) checks the synthetic public schema, including B-tree parent relationships, heap coverage and uniqueness. [EXPLAIN ANALYZE with BUFFERS](https://www.postgresql.org/docs/17/using-explain.html) executes the parameterized listing query and records server execution time and shared buffer hits. Use these numbers to diagnose a local run. They do not measure end-to-end latency or predict hosted performance.

[pgTAP](https://github.com/theory/pgtap) is an option for a SQL-only suite. [pg-mem](https://github.com/oguimbal/pg-mem) is an in-memory emulator. The current check runs Node assertions against the actual application controllers, PostgreSQL roles, stored triggers and indexes. It uses neither alternative. This local check cannot establish the health of the deployed database or its backups.
