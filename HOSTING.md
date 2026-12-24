# Operating HireOnyx on Render

Keep the combined app and API on the existing Render service. PostgreSQL and encrypted Resume objects remain in Neon. Keep secrets in the service environment and retain the existing encryption key. Never put user data on the instance filesystem.

## Release checks

1. Run the [public build and preflight](LAUNCH.md#single-service-public-beta). Verify strict PDF isolation and the restore drill. Match the commit to the PR checks. Record the previous healthy release before changing the service.
2. Use `/api/health` as the Render health path. The server binds early and stays unready until the database grant check passes. On Render, compare the full public `release` in the health response with the GitHub commit. Invited staging displays the first 12 characters. The endpoint checks process readiness only. The availability workflow also verifies a database read through public location counts.
3. On a replacement, the old process stops taking requests and scheduling background work on SIGTERM. It allows up to 25 seconds for active HTTP connections to drain before closing them. Already-started background work can finish using the pool during the host grace period. A forced shutdown can interrupt a request. Verify its result before retrying a write.
4. Check the release in Render Events, fresh health JSON, the login page, an actual job search and [same-tab session recovery](quality/SESSION.md). Confirm sign-out and a fresh administrator challenge. If the release fails, roll back to the previous known-good build and repeat the probes. Keep the database and storage in place.

During startup, the combined service can hold up to 32 browser page navigations for 12 seconds while checking database access. API requests still receive 503 until the checks pass. A gateway error before the request reaches Node is outside this protection. After the page loads, a stalled public listing or location request gets 15 seconds for the first response headers. The remaining time in the original two-minute window covers a shared readiness probe and one retry. A temporary database connection failure on a public listing returns 503 with a two-second retry hint.

Render Free can sleep, run out of shared hours or suspend service. Keep the existing GitHub and Render alerts. Avoid periodic wake-up traffic. After inactivity the client waits for readiness before a session check. That check can retry once after a temporary gateway failure. Login, application, upload and review writes are never replayed automatically. See [Render's free limits](https://render.com/docs/free) and [shutdown behavior](https://render.com/docs/deploys#graceful-shutdown).

## Optional future migration to a Linux VM

**Proposal · 23 December 2026.** No VM has been provisioned or tested. Keep the Render beta and invited staging routes unchanged while evaluating a host. The combined service serves the UI and API at one HTTPS origin. Neon and Resend can stay in place.

## Compare the free options

| Option | Fit for HireOnyx |
| --- | --- |
| [Oracle Cloud Always Free](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier_topic-Always_Free_Resources.htm) | Best candidate for controlling the Linux PDF worker. In the home region, one eligible Ampere A1 VM with 2 OCPUs and 12 GB fits the monthly allocation of 1,500 OCPU-hours and 9,000 GB-hours if unused elsewhere. Capacity varies and Oracle may reclaim idle VMs. |
| [Google Cloud Run](https://cloud.google.com/run/pricing) | Usage beyond the free allowance is billed. Avoid it under a strict zero-charge limit. |
| [Koyeb](https://www.koyeb.com/docs/reference/instances), [Northflank](https://northflank.com/docs/v1/application/billing/pricing-on-northflank) and [Render](https://render.com/docs/free) | Each advises against production on its free tier. Use these plans for trials or demonstrations. |

[Oracle signup](https://docs.oracle.com/en-us/iaas/Content/FreeTier/freetier.htm) usually requires a phone and card. The [India FAQ](https://www.oracle.com/in/cloud/free/faq/) describes temporary authorization holds and the absence of an uptime SLA. If a payment method is off limits, stop before signup. For an approved Free Tier account, keep upgrades disabled. Check the remaining tenancy allowance and the cost of the image, disk, networking and backups. Use only Always Free resources. Stop if the estimate relies on trial credits, paid extras or unavailable capacity.

## Rehearse without changing DNS

1. Choose a supported Ubuntu LTS image for A1. Use a dedicated non-root account and the [pinned Node version](.node-version). Build on arm64 so npm installs the native canvas binding for the VM. Install system Python 3 at `/usr/bin/python3` and `libseccomp.so.2`. Follow the [worker requirements](PDF-ISOLATION.md) for process, memory, filesystem and network isolation.
2. Put TLS in front of the service. Preserve the public Host header, replace untrusted forwarding headers and block direct access to the Node port. Set `TRUST_PROXY_HOPS` only for a verified fixed proxy count. Allow a 5 MiB PDF plus multipart overhead at the proxy. Keep the application's file limit intact.
3. In a clean checkout without credentials, set `FRONTEND_URL` to the approved public HTTPS origin without a trailing slash and `VITE_SUPPORT_EMAIL` to the monitored public address. Unset `VITE_BACKEND_URL`, `VITE_STAGING_ACCESS` and every `STAGING_*` variable. Run from the repository root.

   ```sh
   npm ci --prefix backend --include=optional
   npm ci --prefix frontend --include=dev
   npm run build:public --prefix frontend
   ```

4. Make the release read-only to the service user. Retain `frontend/dist/.hireonyx-origin` and `backend/test/pdf-fixtures.js`. Run this probe as that user under the actual service limits. Stop on any failure. Check a five-page scan alongside API traffic and verify the host boundaries separately.

   ```sh
   env -i PDF_ISOLATION=strict "$(command -v node)" backend/scripts/check-pdf-isolation.js
   ```

5. Rehearse the [hiring workflow](LAUNCH.md) with fictional accounts and isolated storage. The [invited client](frontend/scripts/deployment-policy.mjs) requires a Render API address. Keep it separate. For the combined build, verify the exact public hostname and certificate through a private routing override before switching traffic.

## Cutover and rollback

After approval, verify [recovery](RESTORE.md) and the restricted database grants. Inject the [public service settings](LAUNCH.md#single-service-public-beta) at runtime, including `NODE_ENV=production`, the same `FRONTEND_URL`, the existing Resume key and a monitored `OPERATIONS_ALERT_TO`. Keep owner credentials off the VM. Run `node backend/serve-public.js --check` privately. It checks the build, worker, grants, open registration and reviewer readiness, and writes a temporary encrypted storage probe.

Drain the old writer and its background workers before starting `node backend/serve-public.js` under a supervisor. Verify the release SHA on the host, fresh JSON at `/api/health` and the form at `/login` before routing users. The Render-owned hostname cannot move with the app. Plan for old links and review the [monitor's fixed target](backend/scripts/check-uptime.js) with the [alert procedure](OPERATIONS.md).

If checks fail, keep intake closed. Stop the new instance, restore the last compatible service and routing, then recheck readiness. Preserve application records, object keys and pending work. Never reverse database changes automatically or weaken PDF controls to resume service.
