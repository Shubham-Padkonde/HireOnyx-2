# Moving the public service to a Linux VM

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
