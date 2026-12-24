# HireOnyx operator checks

Run from a private operator environment with Node 24 and the backend dependencies installed. Set `DATABASE_URL` to the restricted API login or a dedicated read-only login with permission to read the columns used in [the aggregate query](backend/src/services/operations.js). Unset `ADMIN_DATABASE_URL`. Never put a connection URL or API key in command arguments, CI output or the frontend.

## Take a snapshot

From the repository root, run this after an incident, release or service restart.

```sh
npm run --silent check:operations --prefix backend
```

The command executes one PostgreSQL read, prints JSON and exits. It adds no public endpoint, scheduler, automatic polling, extra tables or background keep-alive. It makes no email request by default. Running the check can wake a sleeping database. On larger databases, measure query time before scheduling repeat runs.

| Exit | Meaning | Next action |
| --- | --- | --- |
| 0 | No threshold reached in this snapshot | Check independent uptime, delivery and backup signals too. |
| 1 | At least one threshold reached | Read the names in `alerts` and triage below. |
| 2 | Settings, query or notification failed | Check the operator environment, permissions and provider status. If mail failed, the JSON still includes the counts. |

## Opt in to a notification

For a monitored operator inbox only, configure the existing [Resend settings](LAUNCH.md) plus `OPERATIONS_ALERT_TO` as a single address. With `STAGING_EMAIL_TO` configured, the two addresses must match exactly. Use separate credentials for staging and production. A mismatched address or invalid sender configuration stops the explicit notification command. The production preflight validates any configured alert mailbox. If the API starts with a bad alert destination, it logs a configuration error and continues collecting private counts without sending to a fallback address. Keep routine checks independent of email by omitting the flag.

```sh
npm run --silent check:operations --prefix backend -- --notify
```

When an alert fires, the message contains a generic prompt to inspect the operator log. Only the configured sender and operator mailbox are used. The check never includes user addresses, IDs, documents, free text or counts in the email. A stable [Resend idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys) per environment and UTC hour lets Resend suppress repeats, even if the counts change. Each invocation can still make a provider request. The `accepted` result confirms provider acceptance only.

The standalone CLI runs only on explicit invocation. The API also runs a traffic-triggered check as described below. For continuous coverage, configure a private scheduler and independent alerting on missed runs and nonzero exit status. Confirm the costs and data handling first. The same email service may be unavailable during the incident. A database outage prevents snapshot generation. Do not rely on this command alone for short incidents, external delivery failures, identity verification or incident forensics.

## External availability check

The [Public beta availability workflow](.github/workflows/availability.yml) checks the existing Render beta on updates to this repository’s `fix/hireonyx-review` pull request targeting `master`. Forks and unrelated PRs are excluded. Check the separate Actions summary for availability. A successful result applies to the deployed service, which may still run the preceding release.

The workflow runs every six hours on `master`. It uses anonymous GET requests and allows two minutes for a cold start. It checks the Render alias, requires the exact public login redirect, then verifies fresh health JSON, the login page’s local application script reference and aggregate counts from `/api/jobs/locations` at `hireonyx.vellnorth.com`. Zero jobs is a valid result. A redirect to invited staging fails the check. Reading the public counts exercises PostgreSQL and can wake the standard background workers. The monitor never submits a form or retrieves application records. The summary reports the successful attempt number, so a recovered startup delay is visible. Sign-in, inbox delivery and file restoration require separate tests.

Use the Render service Events page to match a failed deploy or restart to its notification. For GitHub, match the workflow run ID and timestamp to the notification in the operator’s inbox. Record the provider, time and receipt outcome without forwarding private logs. A successful probe or enabled notification setting cannot prove inbox receipt. Never cause a live outage to test alerting.

Watch the repository and enable **System → Actions → Email** in [GitHub notification settings](https://github.com/settings/notifications). GitHub offers [failure-only notifications](https://docs.github.com/en/subscriptions-and-notifications/how-tos/managing-github-actions-notifications). Confirm the monitored operator receives them. [Scheduled runs](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) notify the last person who changed the cron expression. Runs can be delayed or dropped, and GitHub disables public schedules after 60 days of repository inactivity. Review the run history for missed checks. Short outages may go undetected.

## Triage signals

These thresholds are starting points for a small demo. Tune them against normal activity before a wider rollout. The checks never suspend accounts, change approvals, retry messages or delete files.

| Signal | Alert condition | First operator check |
| --- | --- | --- |
| `cleanup_overdue`, `cleanup_retries` | Any non-live file at least 10 minutes overdue or with at least 3 attempts | Check API availability, queue progress and private bucket permissions. Preserve cleanup records and let the existing worker retry. Confirm the backlog drains. |
| `mail_overdue`, `mail_retries`, `mail_failed` | Any notice at least 10 minutes overdue, pending after 3 attempts, or failed among notices created in the last 24 hours | Check worker logs, Resend limits, authorized sender and delivery status. Do not resend confidential messages manually. |
| `login_windows` | Any account with at least 8 attempts in its current 5-minute window | Compare with gateway metrics and any reported login outages. The window includes attempts in progress, resets on success and excludes unknown accounts. |
| `admin_failures`, `admin_limits` | At least 5 failed unlocks or 1 admin limit event in 15 minutes | Have a separate operator inspect admin access history and confirm activity with authorized reviewers. Follow the access revocation procedure if misuse is confirmed. |
| `approvals`, `rejections`, `revocations` | At least 12 approvals, 8 rejections or 3 revocations of jobs and companies in 15 minutes | Compare against scheduled review work. An account suspension can cause several revocations. Request an independent review of unexplained decisions. |
| `reports_overdue` | Any job safety report still pending after 24 hours | Assign an independent reviewer and check the backlog. This internal threshold does not promise a public turnaround time. |

Limit access to aggregate logs, especially in a small test environment. Keep them only for the agreed operations retention period. Capture the time, affected service, aggregate signal and resolution in a restricted incident record. Exclude credentials, account data, application content and provider errors. Follow [OWASP logging guidance](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html) and the private response procedures in [the launch checklist](LAUNCH.md).

## Verify locally

With a disposable loopback database ending in `_test` configured as `TEST_DATABASE_URL`, run `node --test test/operations.test.js` from `backend`. The tests use a temporary schema, a read-only snapshot, fictional records and a simulated sender. They check healthy and alert exit statuses, redaction, startup failure, retry deduplication keys and the owner-only staging restriction.

## Production-mode monitoring and retention

In addition to the CLI, the API checks aggregate signals on the first non-health request and then on subsequent traffic at most once every 15 minutes per process. It writes aggregate warnings to restricted service logs. The invited demo sends generic alerts only to the configured test inbox. Other installations must set `OPERATIONS_ALERT_TO` with a validated Resend sender to enable delivery. One key per UTC hour suppresses duplicate accepted warnings. A sleeping service has no independent heartbeat. Monitor missing checks and provider incidents separately.

**Public retention review counts records only.** On the first eligible API request and at most once per 15 minutes per process thereafter, the server counts selected and rejected applications whose decision is more than 180 days old. It logs the eligible count and zero removals. The count excludes pending, active, reopened and undated records. A new selection or rejection starts a fresh clock. An inactive service cannot check on a fixed schedule.

Leave both retention variables unset for the public default, or explicitly set `APPLICATION_RETENTION_MODE=report` and `APPLICATION_RETENTION_DAYS=180` together. The public release check and production startup reject other combinations, including purge. Leave both unset on invited staging, which uses manual withdrawal only.

For a withdrawal, the candidate confirms the submission in My Applications. The transaction removes the application, cover letter and stored notices, revokes access and queues the encrypted PDF for removal. Monitor the cleanup backlog and investigate failures. For a support request, verify the requester before taking action. Check any applicable holds, record the scope without copying documents, verify completion and communicate any outstanding exceptions. Treat employer downloads, mail already delivered, audit evidence, account records and backup expiry separately. Reconcile withdrawals after any restore before opening access.

The batch removal helper is exercised on disposable data. A future scheduled deletion policy requires separate approval, notice, hold handling, a recovery plan and a reviewed code change. Do not use the helper to bypass these checks.
