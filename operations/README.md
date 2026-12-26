# Hiring workflow release

The default profile runs one API process with PostgreSQL, private object storage and isolated PDF subprocesses. The extra services below are opt-in. The code does not buy infrastructure, schedule cloud backups or make a sleeping web host always available.

## Upgrade one environment at a time

1. Use the [pinned Node release](../.node-version) and locked dependencies. Rehearse on an isolated database with fictional applications and a test mailer. Confirm recovery, access controls and deployment ordering before merging to an auto-deployed branch.
2. For an existing saved-jobs deployment, confirm the database and recovery point, then run only [upgrade-write-receipts.sql](../backend/src/db/upgrade-write-receipts.sql) as owner with stop-on-error enabled. It checks the existing schema and restricted roles before committing. Resolve any role-name differences or failed checks before proceeding. For a new database use [schema.sql](../backend/src/db/schema.sql) and [runtime-grants.sql](../backend/src/db/runtime-grants.sql). Withhold owner credentials from the API. The new preflight checks permissions on `write_receipts`. Keep this additive migration on rollback.
3. Follow [Argon2id migration](../backend/PASSWORD_SCREENING.md#argon2id-migration). Use `PASSWORD_WRITE_FORMAT=bcrypt-bridge` during the first rollout. Confirm all sign-in and recovery paths on both credential formats and keep a healthy dual-reader release. Enable the default Argon2id writes only after every bcrypt-only instance has drained. Legacy accounts upgrade on successful sign-in.
4. Follow [launch checks](../LAUNCH.md) separately for invited staging and public traffic. Deploy a pinned API revision with pagination and Idempotency-Key support before updating a separate frontend. Refresh older dashboard tabs that assume private lists are complete. The new board has a one-time read fallback for an older filter contract. Never retry a write without its key to work around a CORS error. Verify saved jobs, application receipts, review controls, downloads, withdrawal and the public domain. Compare the public health release SHA and invited health prefix with the intended Git commit. A merge leaves manually deployed services unchanged.
5. Test optional infrastructure in isolation before enabling it. Check capacity, credentials, regional data handling, retention and the privacy notice first. Keep application session, queue and document keys separate. Never use a production database, queue or inbox in CI.

## Retry and visibility rules

- The UI sends a UUID in `Idempotency-Key` for new jobs and applications. Retrying an unchanged draft in the same form reuses it. Refreshing or reopening the form can generate a new key. After an uncertain result, inspect the dashboard before starting a new draft.
- The API stores a keyed digest of the caller, operation and key, a payload fingerprint and a result ID in the same transaction. Matching retries read the current owned record. A changed payload or withdrawn record returns 409. Old clients still have application uniqueness and listing revision checks. Never replay arbitrary writes at the proxy.
- Cleanup is traffic-driven and removes up to 1,000 receipts older than 24 hours per pass. Rotation of the shared session secret ends recognition of previous keys. One blocked in-flight PDF upload can return 429. Check the result before retrying.
- Interactive private lists use stable ordering, pages of 48 by default, and a maximum of 50. Changing data can move page boundaries. Refresh before acting on a stale row. Reports and selectors load the remaining pages for complete totals. Current approval and ownership are checked again when the user acts.
- Only reversible bookmarks update optimistically. Approval, acceptance, submission, status changes and withdrawal wait for confirmation. A failed bookmark write restores the earlier state.
- The public server encodes immutable JS and CSS of at least 1 KiB once on startup when Brotli saves bytes. It negotiates with the client, leaves range requests to static serving and excludes API data and documents.

## Cold starts

The public service can return a small 503 recovery page when a browser waits 12 seconds for startup checks. After a successful visit to hireonyx.vellnorth.com, supported browsers can also show it on a network error or gateway 502, 503 or 504. The worker handles only GET document navigations to the home page, jobs, locations and privacy. It stores no pages or API responses. A first visit can still see the host's startup screen or gateway error before the service can respond.

The page tries up to eight credential-free health reads, then offers manual retry. A successful read reopens the requested page once, preserving its search. The page does not replay form submissions. The availability check still requires the alias redirect, fresh API health, login HTML and public database counts.

## Optional runtime settings

| Setting | What it enables |
| --- | --- |
| `REDIS_URL`, `CACHE_NAMESPACE` | Cache anonymous, unfiltered public city totals for 15 seconds. Use a distinct namespace per environment and a verified TLS connection. Plain Redis is limited to loopback. Cache failure falls back to SQL in single-process mode. |
| `REPLICA_MODE=shared` | Use shared Redis request limits with keyed identities. A counter outage returns 503. Use a non-evicting store with capacity monitoring. The [HAProxy profile](scale/README.md) supplies loopback replicas and trusted forwarding. |
| `PDF_QUEUE_URL`, `PDF_QUEUE_KEY`, `CACHE_NAMESPACE` | Use a dedicated private Redis 7+ memory-only queue and a fresh 32-byte hex key. Run `PDF_ISOLATION=strict node backend/scripts/pdf-worker.js` with only worker settings. Restrict access and disable persistence, backups and command logging for this queue. |
| `API_TELEMETRY=1` | Enable structured request events and p95 summaries outside production. They are on by default in production. |
| `P95_WARN_MS` | Positive latency threshold in milliseconds. Default 1500. |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`, `HIREONYX_TRACE_RATIO` | Optional operator-controlled OTLP/HTTP trace receiver over HTTPS or loopback HTTP, including the traces path. Sampling defaults to 0.1. Values range from 0 to 1. Omit the endpoint to disable exports. |

Only city counts are cached. Successful API changes to jobs, approvals and companies invalidate them. Updates made outside the API and changes during a cache outage can take up to the TTL to appear. Availability checks force a database read. Job details, matching inputs, private lists, access decisions and application eligibility use the current source of truth.

The PDF queue holds up to eight waiting tickets. Each API process still bounds memory by admitting one upload at a time. Workers receive encrypted inputs with a 30-second expiry, and encrypted results expire after 10 seconds. The API waits for the result with a 21-second deadline and bounded Redis operations. It cleans up on cancellation. A worker cannot write an application. Only a successful queue poll starts the heartbeat. If polling fails, it expires within 12 seconds unless another healthy worker refreshes it. A missing heartbeat fails readiness. A crashed worker can lose an in-flight job, which fails closed. No automatic retry or downgrade to unisolated processing occurs.

## Monitoring and recovery

Filter JSON logs by `event`. Use `api.request` for the route template, status, duration and server-generated request ID. `api.latency` gives the nearest-rank p95 by route and replica every minute, at 2,048 observations or on clean shutdown. Inspect count and error rates together. Low traffic can produce a one-request window. Combine raw durations for a fleet percentile. Never average per-process percentiles. A warning is a log event. Forwarding alerts or keeping dashboards requires an approved monitoring destination.

Optional traces connect requests to PDF, scoring and Resend spans. Do not attach real account identifiers, raw paths, query strings, provider content or documents. Circuit breakers limit retries after repeated dependency failures and admit one recovery probe. Health, uptime, queue delivery and backups are separate signals.

- [Independent encrypted backups](backup/README.md) require a private host, an independent mount, protected keys and retention controls. Follow [restore instructions](../RESTORE.md) before reopening an isolated recovery copy. A scheduled copy does not prove that restoration works.
- [Guarded rollback](rollout/README.md) runs from an exclusive release runner. Verification is read-only by default. An approved compatible release pair is mandatory for automatic rollback. A first dual-reader release has no eligible fallback. A gateway timeout alone never authorizes a rollback.

## Reproduce the additional checks

Follow [local setup](../DEVELOPMENT.md) with a disposable PostgreSQL database whose name ends in `_test`. Install Redis 7+, HAProxy, OpenSSL and PostgreSQL client and server tools on an isolated Linux host. Run as an unprivileged user.

```sh
node --test --test-concurrency=1 operations/rollout/guard.test.js operations/scale/profile.test.mjs backend/test/replicas.js
npm run test:coverage --prefix backend
PDF_ISOLATION=strict npm run test:journey --prefix backend
npm test --prefix frontend
```

Run the [archive drill](backup/README.md#repeat-the-local-test) in its own environment. The [CI workflow](../.github/workflows/checks.yml) also runs the browser matrix, isolated role checks, load tests and dependency audits.
