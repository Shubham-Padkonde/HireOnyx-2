# HireOnyx staging and launch checklist

Use the invited staging deployment with fictional data first. Public pages and approved listings are visible to visitors. Keep real Resumes out of staging. A passing local suite does not verify hosting, backups, DNS or inbox delivery.

For free staging, use a separate Vercel preview, one Render Free web service, a dedicated Neon Free project for PostgreSQL and private object storage, and Resend Free for one test inbox. Keep existing Railway services and billing unchanged. The Railway instructions below apply only to deployments that already have an eligible Free workspace.

Leave paid add-ons, external AI, overages and always-on services disabled. These plans suit a low-traffic demo. A sender domain may cost money and no provider guarantees permanent free capacity.

## Public release checks

**Upgrading an existing deployment** from the saved-jobs release requires the [incremental receipt migration](backend/src/db/upgrade-write-receipts.sql) and [dual-reader password rollout](operations/README.md). Rehearse these steps on an isolated copy before switching any branch used for automatic deployment. A bcrypt-only rollback can lock out users after their credentials migrate.

The repository includes a [reviewer and data access check](ASSURANCE.md), a [strict PDF worker test](PDF-ISOLATION.md) and a [historical archive procedure](RESTORE.md). Run these against the release environment separately from the ordinary build tests. Never place a production key, user data or a database snapshot on GitHub.

Merging code can trigger a host deployment. Check the production branch settings first and keep traffic closed until you have verified both services. Preserve the previous frontend, API revision and database backup for rollback.

1. Provision an independent production database and private bucket. Use the current schema and restricted grants in section 3. Leave the staging database intact. Never promote a staging snapshot or copy invitations, demo listings, application files or authentication secrets into production. For an existing service, rehearse a separate migration of authorized records and their matching file keys.
2. Confirm who controls the public API and web origins. Verify the intended API release and database before routing users to it. The default [Vercel policy](frontend/vercel.json) allows only `'self'` for connections. The hosted build stops until a public API has been pinned. Set `VITE_BACKEND_URL` in your shell to the confirmed lowercase HTTPS origin, without credentials, trailing slash, path, query or fragment. From the repository root run the following commands.

   ```sh
   npm run pin:api --prefix frontend -- "$VITE_BACKEND_URL"
   git diff -- frontend/vercel.json
   ```

   Review and commit the policy change with the release. The command updates only the local file. It rejects the retired Railway host and common staging labels, but cannot verify ownership or detect a test service behind an unmarked hostname. Set the identical `VITE_BACKEND_URL` in the production frontend project and set `FRONTEND_URL` on the production server to the public web origin. Never use the invited API for public traffic.
3. Use independent signing and encryption keys, a verified sender and an independent reviewer with a verified mailbox and authenticator. Remove every `STAGING_*` setting and `VITE_STAGING_ACCESS` entirely. Use `NODE_ENV=production` on the API. The normal build rejects staging-only content. The invited build retains its own banner, setup flow and search engine exclusion.
4. After provisioning the reviewer, run these commands from the repository root with the respective service environments. Keep service secrets off the frontend host.

   ```sh
   npm run check:production --prefix backend
   npm run check:hosting --prefix backend
   npm run --silent check:operations --prefix backend
   VERCEL=1 VITE_BACKEND_URL="$VITE_BACKEND_URL" npm run build --prefix frontend
   ```

   The first check reads the restricted database and checks settings, known invitation and sample markers, and reviewer configuration. It sends no mail and removes no data. Inspect data provenance separately. The second checks private storage with a temporary encrypted object. The third collects [operations counts](OPERATIONS.md#take-a-snapshot) without sending email. Investigate nonzero exits and verify the alert channel independently. The last creates the public frontend. Deploy that build with the reviewed API and verify the job feed, sign-in gates, admin unlock and independent email delivery before opening intake.
5. Confirm a privacy contact, retention schedule, deletion and recovery procedures, operational alerts and incident ownership. Verify independent restore, PDF isolation and expected capacity. Leave external AI off until provider privacy and spending settings are approved. If a check fails, keep traffic closed and restore the previous compatible services. Never run a destructive database rollback automatically.

### Single-service public beta

The public launcher enforces the strict Linux worker profile before accepting a document. Use a non-root service account. Run the [no-credentials isolation test](PDF-ISOLATION.md) in the same runtime first. A missing runtime dependency or denied kernel operation stops this profile. Do not roll back to a less restrictive document worker to unblock a launch. A successful test on the GitHub runner does not establish hosting isolation.

Use the [Node version pinned in the repository](.node-version) for the API and release tests. A [Render NODE_VERSION setting](https://render.com/docs/node-version) takes precedence. Check the effective version in the build log and keep the pin current through reviewed updates.

Configure the monitored `OPERATIONS_ALERT_TO` mailbox on the backend before removing the reviewer-only restriction. Keep private alert details out of the public contact address. The service checks that its existing operator destination is usable with the configured sender. It does not send a test email. Verify actual incident notification delivery separately.

For a deployment that hosts both the production UI and API on a single HTTPS origin, use the repository root and Node 24. This is an alternative to the separate frontend host and API pin in steps 2 and 4 above. The public build pins the API to the exact service origin and the server requires a matching build. It rejects staging settings and never serves the repository. The default API-only entry point is unchanged.

1. For an existing installation with public signup, private Resume storage and restricted runtime grants that only lacks saved jobs, verify a recovery point and run [the incremental upgrade](backend/src/db/upgrade-saved-jobs.sql) as the owner before updating the API. Check the target project first. The upgrade preserves existing jobs and applications. If the new service fails its checks, keep the previous revision serving traffic and leave the additive table in place.

   For a new installation, apply the schema and runtime grants, including the two signup tables and the saved_jobs table, before updating the API. Apply schema.sql and then runtime-grants.sql with the owner login. The runtime role needs SELECT and DELETE on saved_jobs plus INSERT on its seeker_id and job_id columns. Keep the previous API in place until the new checks pass. Use an independent restricted login, private bucket, email sending key and signing and storage secrets. Never reuse invitation or reviewer credentials. Set the normal backend settings below and a monitored, publicly visible `VITE_SUPPORT_EMAIL`. Set `FRONTEND_URL` to the exact HTTPS origin without a trailing slash, or let Render supply `RENDER_EXTERNAL_URL`. Leave `VITE_BACKEND_URL` unset. Use either the normal 64-hex storage key or a separate provider-generated 32-byte standard base64 key in `RESUME_KEY_BASE64`. Keep a secure recovery copy of the key. Never set both.
2. For the first reviewer only, temporarily set `REGISTRATION_REVIEWER_EMAIL` to their exact lowercase mailbox. This permits only seeker registration for that address. It does not automatically grant admin access. Open the site and verify the account. Choose the one-time pairing procedure below or use the manual operator procedure in section 3. Test admin sign-in and lock. Keep existing production mail traffic and DNS unchanged throughout setup.
3. Run the following commands in a private deployment environment with production variables. For Render use manual deployments and `/api/health`. Use the first four commands as the build step and the last as the start command. The check runs before a deploy, outside the request path. It verifies grants and storage using one temporary encrypted probe. It requires a verified reviewer and checks for sample records after the initial mailbox restriction is removed.

   ```sh
   npm ci --prefix backend --include=optional
   npm ci --prefix frontend --include=dev
   npm run build:public --prefix frontend
   node backend/serve-public.js --check
   node backend/serve-public.js
   ```

4. Remove the initial mailbox restriction and rebuild only after the role, mail delivery and storage checks pass. Confirm a second controlled address can register and a recruiter still needs manual approval. To pause signup, reinstate the restriction and redeploy. Active accounts remain intact. Keep signup and its API on the same release. Older clients without the email challenge will be asked to request a new code.
5. The free beta defaults to 50 new-registration email attempts per UTC day across API replicas. Change `SIGNUP_EMAIL_DAILY_LIMIT` only after checking other mail activity. Failed deliveries still consume reservations. Unused signup challenges expire after ten minutes. On public deployments, traffic triggers cleanup of mailbox digests after their one-hour rate window. Only daily aggregate counts remain. Keep external AI disabled. Configure privacy contact and active retention disclosures to match the service before changing policy.

<a name="switch-the-public-render-service-to-hireonyxvellnorthcom"></a>

#### Check the production and staging domains

1. Verify HTTPS, `/api/health` and job search at **`hireonyx.vellnorth.com`**. This is the public Render service. Use `FRONTEND_URL=https://hireonyx.vellnorth.com` for build and runtime, leave `VITE_BACKEND_URL` unset and verify the public origin in email links and availability checks.
2. Keep **`jobs.vellnorth.com`** on the separate Vercel project for invited staging. Verify the staging notice and the [invitation restrictions](#invited-staging-accounts). A bookmark on this domain opens staging. Never send a public applicant there.
3. If rolling back the public build, restore the previous tested revision on the public service. Keep staging isolated and verify the public hostname again. Leave root and mail records intact.

#### Pair the first reviewer on the restricted single-service build

1. Confirm the sole operator’s UUID, verified email, active status and seeker role through the database owner. Set `INITIAL_REVIEWER_ID` to that exact lowercase UUID and generate an independent 32-byte secret in the backend secret manager for `INITIAL_REVIEWER_KEY` (64 lowercase hexadecimal characters). Keep `REGISTRATION_REVIEWER_EMAIL` set to the verified address. Never configure a manual seed for this UUID or reuse a staging key.
2. Rebuild and deploy with the restriction in place. The client receives only a flag enabling the pairing screen. The database owner must still provision the verified account using the grant transaction in section 3. Granting the role ends existing logins. The grant alone permits no review action.
3. Sign in again at `/admin`. Request a fresh email code and confirm it in the same tab. Scan the QR locally in the authenticator app and enter its current six-digit code within five minutes. Keep codes, screenshots and setup keys private. Confirm the queue opens, then lock the panel. The first successful unlock closes pairing, including after password resets.
4. Keep the ID and secret stable. Remove only `REGISTRATION_REVIEWER_EMAIL` and rebuild. The release check requires an active reviewer with a recorded unlock and a used authenticator time step. The open build omits the QR screen and the API refuses setup. Keep the original service restricted if the check fails. If the device or key is lost, revoke access and use the independently verified manual recovery procedure in the [admin setup guide](DEVELOPMENT.md#set-up-the-separate-admin-panel).

## 1. Protect existing accounts and data

- [ ] Retire previously shared demo credentials, including any reused elsewhere. Disable or remove those accounts where appropriate, inspect sign-in history and revoke old sessions by rotating the API signing secret. Treat any credentials published in Git history as exposed.
- [ ] Confirm the production database is the Node/pg schema. The legacy Supabase schema requires a separate migration. Create an encrypted backup and rehearse restoring it on an isolated database before changing live data.
- [ ] Keep production, staging and local databases, API keys, email senders and reviewer accounts separate. Check which branches both hosts auto-deploy. Vercel Git deployments are disabled for `fix/hireonyx-review`.

## 2. Configure the server

Use Node.js 24, root directory `backend`, build command `npm ci --include=optional` and start command `npm start`. The native PDF renderer needs the platform package. Let the host assign `PORT`. Use `/api/health` as the deployment health check. Avoid external keep-alive checks, scheduled requests and separate workers. Keep secrets in the backend host's secret manager. Never paste secret values in chat, tickets, Vite variables or build logs.

### Render Free staging

1. In a [Render Hobby workspace without a payment method](https://render.com/docs/free), choose **New → Web Service** and select **Free** for compute. Confirm the estimate is $0. Stop if asked for billing details, a paid plan or a paid add-on. Check existing workspace usage before deploying.
2. Connect only the HireOnyx repository. Select `fix/hireonyx-review` and check the displayed commit against the reviewed revision before deploying. Disable automatic deployments while testing. Choose the same region as Neon when available, such as Singapore. Set `NODE_VERSION` to a [supported Node 24 release](https://render.com/docs/node-version).
3. Use the settings below, the Neon storage mapping and the owner-only email settings in section 4. Run the owner setup in section 3 and validate the restricted credentials before accepting submissions. Use the service's HTTPS `onrender.com` origin for the staging frontend.
4. Render's [edge and load balancers](https://render.com/articles/how-render-handles-ddos-attacks) forward client information. Keep `TRUST_PROXY_HOPS=0` until you verify the [Express proxy chain](https://expressjs.com/en/guide/behind-proxies.html) for every route to this service. With zero, different users can share a proxy's rate limit. Before public use, confirm separate clients get distinct limits and arbitrary forwarded headers cannot override the client IP.

### Shared backend settings

| Backend variable | Required setting |
| --- | --- |
| `NODE_ENV` | `production` |
| `FRONTEND_URL` | Exact HTTPS frontend origin for this environment. Set the stable Vercel staging address here and redeploy after it is assigned. |
| `DATABASE_URL` | Use the **direct** Neon connection as `hireonyx_api`. Turn off pooling in Connect and use the hostname without `-pooler`. URL-encode credentials. The API maintains a four-connection maximum, per-session timeouts and a ten-second idle timeout. Remote TLS must validate. URL query parameters cannot disable validation. Configure trusted roots separately if needed. |
| `JWT_SECRET` | Fresh random signing secret per environment. Rotating it invalidates existing sessions and outstanding challenges. |
| `RESUME_ENCRYPTION_KEY` | A different 32-byte secret encoded as 64 hex characters. Keep it stable across restarts and replicas. The API refuses to start without it. |
| `EMAIL_PROVIDER` | `resend` |
| `RESEND_API_KEY` | Separate sending-only key. Restrict it to the verified domain when using one. |
| `RESEND_FROM` | `onboarding@resend.dev` for owner-only staging. For production use a single plain address on the verified domain. |
| `STAGING_EMAIL_TO` | With the test sender, set the exact lowercase Resend account email. Remove this variable entirely for normal production delivery or SMTP. A blank value is invalid. |
| `ADMIN_TOTP_SECRETS` | Private JSON mapping approved account UUIDs to distinct authenticator seeds. An empty object disables unlock. |
| `TRUST_PROXY_HOPS` | Default 0. Only increase after verifying a fixed trusted proxy chain and blocking direct connections. Confirm rate limits work for separate real clients. |
| `OPENROUTER_DAILY_CALL_LIMIT` | Leave at 0. Keep `OPENROUTER_API_KEY` and `OPENROUTER_MODEL` unset for local keyword matching only. |

### Private Neon Object Storage for staging

Use a dedicated [private bucket](https://neon.com/docs/storage/overview) on the staging branch. In Neon **Settings → Credentials**, create a [branch credential](https://neon.com/docs/storage/authentication) with only `storage:read` and `storage:write`. These credentials work across the branch, so keep unrelated buckets separate. Under **Connect → Storage**, check the S3 endpoint and region. Configure the API and the private shell used for hosting checks with the same values.

| Backend variable | Neon value |
| --- | --- |
| `RESUME_PROVIDER` | `neon` |
| `RESUME_BUCKET` | Exact private bucket name, such as `hireonyx-staging-resumes` |
| `RESUME_REGION` | `AWS_REGION`, such as `ap-southeast-1` for Singapore |
| `RESUME_ENDPOINT` | Branch-specific HTTPS `AWS_ENDPOINT_URL_S3` without a bucket name or path |
| `RESUME_ACCESS_KEY_ID` | Storage credential's `AWS_ACCESS_KEY_ID` (`token_id`) |
| `RESUME_SECRET_ACCESS_KEY` | Storage credential's `AWS_SECRET_ACCESS_KEY` (`s3_secret_access_key`) |

Leave `RESUME_FORCE_PATH_STYLE` unset. The API automatically uses [Neon's required path-style S3 requests](https://neon.com/docs/storage/s3-compatibility). Keep the bucket private and credentials off the frontend. The API serves authorized downloads and retries file deletion. Neon does not enforce S3 lifecycle expiry or versioning. Test backup and recovery independently. Switching providers only changes where the app looks for files. Plan a verified copy before switching an existing bucket.

### Alternative for an eligible Railway Free workspace

Use one serverless API replica and a Railway HTTPS service domain. Check [Free plan availability](https://docs.railway.com/pricing/free-plan) after the trial. A limited trial can restrict outbound connectivity or exclude buckets. Stop if a paid upgrade is required.

Create a [Railway bucket](https://docs.railway.com/storage-buckets) named `Resumes` for this environment only. Keep it private. Set these **reference variables on the API service** using the bucket's read/write credentials. Substitute the actual service name if different. For local tools use the resolved values from Credentials. Do not put credential values or object links in the frontend.

```dotenv
RESUME_PROVIDER=railway
RESUME_BUCKET=${{Resumes.BUCKET}}
RESUME_REGION=${{Resumes.REGION}}
RESUME_ENDPOINT=${{Resumes.ENDPOINT}}
RESUME_ACCESS_KEY_ID=${{Resumes.ACCESS_KEY_ID}}
RESUME_SECRET_ACCESS_KEY=${{Resumes.SECRET_ACCESS_KEY}}
```

Use `BUCKET` as the S3 identifier. The display name in `RAILWAY_BUCKET_NAME` is different. Use the base HTTPS storage endpoint without a bucket prefix. New buckets use virtual hosting. Only legacy path-style buckets require `RESUME_FORCE_PATH_STYLE=true`. No public URL, frontend CORS permissions or filesystem volume is needed. Do not set a lifecycle rule that removes live Resumes.

### Signing and encryption keys

For a fresh install generate the two secrets separately in a private terminal. Run the command twice and save each result to its own setting. **Keep the original PDF key when migrating existing files.**

```sh
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

**Back up the PDF key separately from PostgreSQL.** [Check a restored demo](RESTORE.md#check-a-restored-demo) with a fictional application and test its download after a restart. A new key cannot read previously stored documents. Before rotating, plan a controlled re-encryption and account for older backups. There is no automatic re-keying. Legacy application text and cover letters do not use this field encryption. Encrypt the database volume and backups.

## 3. Apply database changes and grant access

Choose a dedicated [Neon Free project](https://neon.com/docs/introduction/plans) and a database with a direct connection. Enable scale-to-zero. Stop the old API and other writers before the final snapshot. Rehearse the procedure on staging first.

In a private operator shell, point `PGSERVICEFILE` at a [service file](https://www.postgresql.org/docs/current/libpq-pgservice.html) with separate `[hireonyx_source]` and `[hireonyx_target]` entries. Set each entry's `host`, `port`, `dbname`, `user`, `sslmode=verify-full` and `sslrootcert` path to a trusted CA bundle. Point `PGPASSFILE` at a separate [password file](https://www.postgresql.org/docs/current/libpq-pgpass.html) with exact matching entries. Keep both files outside the repository, accessible only to the operator (mode `0600` on Unix). Use a read-only source account and the target owner. Never put passwords or connection URLs in command arguments, shell history or logs.

**Moving the database itself** is a separate step from applying the schema. Skip the copy for an empty installation. For existing Node/pg data, check that the snapshot, indexes and migration overhead fit the destination. Use a trusted private machine, compatible PostgreSQL tools, an encrypted disk and a fresh empty target. Verify row counts, permissions, sequences, history and sample downloads before retiring the source. Never connect a staging mail worker to copied real recipients.

Run the copy in a fresh private directory on the encrypted disk, outside the checkout. Confirm the two services point to different databases. Stop on any error.

```sh
umask 077
pg_dump --no-password --format=custom --no-acl --no-owner --file=hireonyx.dump --dbname=service=hireonyx_source
pg_restore --no-password --exit-on-error --single-transaction --no-acl --no-owner --dbname=service=hireonyx_target hireonyx.dump
```

On first setup create the roles **through SQL** in an owner `psql` session. [Neon's default Console-created roles](https://neon.com/docs/manage/roles) can have administrator privileges. Keep both roles unable to sign in until a secure credential destination is ready. Do not recreate roles that are already provisioned. Confirm the restricted role lacks schema creation privileges, especially on a database upgraded from PostgreSQL 14.

```sql
CREATE ROLE hireonyx_runtime NOLOGIN;
CREATE ROLE hireonyx_api NOLOGIN;
GRANT hireonyx_runtime TO hireonyx_api;
```

**Before deploying this review**, apply both scripts to the intended database. This revision adds `users.login_attempts` and `users.login_window_started_at`. Production-mode startup checks effective column access and rejects excessive identity or audit privileges. This revision also binds applications and reports to listing revisions, adds decision timestamps for optional retention, and expires employer verification after 180 days. Apply both scripts before starting the new API. Old tabs must reload to send revision-aware submissions. The old grants alone are insufficient. Do not give the API an owner connection to resolve a failed check.

From the repository root, run both scripts as owner on fresh installs and upgrades. If any step fails, stop. Inspect the cause and restore or reconcile before reopening intake.

```sh
psql -X --no-password --dbname=service=hireonyx_target -v ON_ERROR_STOP=1 -f backend/src/db/schema.sql
psql -X --no-password --dbname=service=hireonyx_target -v ON_ERROR_STOP=1 -f backend/src/db/runtime-grants.sql
```

For a new installation, keep both roles unable to sign in until the private host is ready. Use the same private operator environment to open the owner session below. If the handoff is deferred, clear the file settings and configure them again before connecting.

```sh
psql -X --no-password --dbname=service=hireonyx_target -v ON_ERROR_STOP=1
```

Confirm the intended database, role membership and privileges. Set a new random password at the owner’s `psql` prompt. Only after that succeeds, enable login for the API role. Keep the group permanently unable to sign in.

```sql
\password hireonyx_api
ALTER ROLE hireonyx_api LOGIN;
\q
```

In the operator shell run `unset PGSERVICEFILE PGPASSFILE` after finishing the owner steps, including on upgrades and failed runs.

**Existing inline PDF files** require the original encryption key, `RESUME_PROVIDER`, the five resolved bucket settings and an owner connection. Skip this section on a fresh staging database. Run `npm ci --prefix backend --include=optional` before injecting secrets. The Node migration needs the direct target owner URL as `ADMIN_DATABASE_URL` in its private process environment only. Never set it on the API. Run the read-only count first, use `--apply` only after confirming backups and capacity, then verify zero pending files.

```sh
npm run migrate:resumes --prefix backend
npm run migrate:resumes --prefix backend -- --apply
npm run migrate:resumes --prefix backend
unset ADMIN_DATABASE_URL
```

The migration authenticates each document, uploads the original encrypted bytes and reads them back before clearing the database copy. Each verified row commits separately. If a step fails, the current row keeps its inline data. Check settings and repeat the dry run before resuming. Existing text submissions remain readable. Migration never reconstructs a PDF from text. Database backups and old row versions may retain earlier data. Allow space for those, and back up the bucket too. When restoring, keep the API stopped until object IDs, outstanding deletion records, the matching encrypted files and key are reconciled.

**Before opening traffic**, run `npm run check:hosting --prefix backend` once in a private environment with the actual API settings, including `NODE_ENV=production`, the restricted `DATABASE_URL` and resolved bucket secrets. From the `backend` directory use `npm run check:hosting`. Render Free has no interactive service shell. Use a trusted operator machine with the same environment or set the first start command to `npm run check:hosting && npm start` and revert to `npm start` after the check passes. It checks role restrictions and the schema, then writes, reads and deletes a small encrypted probe. An interrupted probe can be cleaned up on the next API start. The command sends no email. Test real delivery and historical downloads separately.

- [ ] Verify the restricted login cannot create tables, add reviewers, change audit history or insert Resume text. Reapply grants after upgrades. New submissions require the new API and frontend together.
- [ ] Review existing listings, historical access and company approvals before reopening intake. Prior text applications remain readable. No original PDF can be recovered for them.
- [ ] Follow [admin setup](DEVELOPMENT.md#set-up-the-separate-admin-panel). Independently confirm each reviewer and provision a unique authenticator key before granting access. For first-reviewer pairing, scan the QR after this grant while signup remains restricted. Sign in again at `/admin`. Test rejection of a reused code and removal of reviewer access. Have a second person available for conflicts and recovery.

Keep the release private during enrollment. Register a dedicated seeker account, verify its mailbox and configure its independent authenticator. From a private operator terminal with the target owner service and password files configured, run the following command. Enter only the verified account UUID and exact sign-in email at the prompts. Check for one insert and a successful commit. A mismatched, disabled, unverified or previously granted account leaves existing sessions and grants unchanged. For revocation, see [runtime-grants.sql](backend/src/db/runtime-grants.sql).

```sh
psql -X --no-password --dbname=service=hireonyx_target -f backend/src/db/grant-reviewer.sql
```

## 4. Connect the frontend and email

- [ ] For the public Vercel project use **frontend** as the project root, `npm run build` and output directory `dist`. Follow the [release checks](#public-release-checks) above to pin the API. Rebuild after any origin change. Local previews also allow loopback HTTP.
- [ ] For invited staging, verify the reviewed commit and use the separate staging command below. It writes its own exact Render origin and indexing restrictions to `dist` without editing the public policy. Check the browser's requests and confirm they go only to the invited API.
- [ ] For **owner-only staging**, use `RESEND_FROM=onboarding@resend.dev` and `STAGING_EMAIL_TO=owner@example.test`, replacing the example with your actual lowercase [Resend account address](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain). Confirm one code arrives there. New registrations are restricted to that address by default. The optional invitation mode below disables public signup completely. Use the [local journey test](DEVELOPMENT.md#reproduce-the-checks) for multi-account mail. Never reuse one person's verification code for another account.
- [ ] For **multi-account delivery**, verify a domain you control in [Resend](https://resend.com/domains). Publish its exact DNS records and check verification. Create the [sending key](https://resend.com/api-keys) on the server. Test recruiter and candidate codes, password reset, password-change alert, application receipt and status updates in controlled inboxes. Check delivery, bounces, complaints, expiry and duplicate suppression. No separate SMS service is required. See [email checks](REVIEW.md#email-acceptance-checks).

### Optional custom domain for invited staging

1. Add an unused subdomain such as `jobs.example.org` to the **isolated staging project** on Vercel. Use its recommended DNS record. Keep existing website and mailbox records intact. Confirm Vercel reports a valid certificate.
2. Keep `FRONTEND_URL` as the canonical origin for links. Add `STAGING_FRONTEND_URL=https://jobs.example.org` on the API to allow the additional origin. These two exact origins must differ. Invitation mode is required. Check a job search from both origins. Remove the extra origin before releasing the hostname.
3. For an optional custom sender, add the subdomain to Resend for sending only. Verify the provider's DKIM, SPF and return-path MX records. Avoid replacing the apex MX or SPF settings. If verification fails, keep the original test sender.
4. After verification set `STAGING_SENDER_DOMAIN=jobs.example.org` and `RESEND_FROM=no-reply@jobs.example.org` together. Keep the owner inbox, invitations and admin settings unchanged. Confirm one test message arrives at the owner inbox. To revert, remove `STAGING_SENDER_DOMAIN` and restore `RESEND_FROM=onboarding@resend.dev` together. Remove all staging options before any public launch.

### Invited staging accounts

Use this mode only on a separate demo database for a single tester. The three logins share one controlled inbox. This can exercise role checks but cannot establish independent real-world hiring authority. Never load production data or customer Resumes.

Setting `STAGING_TEST_USERS` disables signup and limits sign-in, existing sessions and password recovery to the configured UUID, email and role for each invite. An older account in the same database has no invitation by default. The owner needs both the matching `STAGING_ADMIN_ID` and `STAGING_EMAIL_TO` to sign in as a seeker. Admin actions still require the reviewer grant and authenticator. Setting `STAGING_EMAIL_TO` alone does not enforce this invitation list.

1. Provision three fresh users and matching profiles using the database owner. Give each user a new random UUID, a non-login password marker `!invite-no-login` and a null verified address. Never promote an existing account or put a password or authenticator key in SQL. Set the admin's role to `seeker`, use the exact Resend owner mailbox, and grant only that account a row in `reviewers`. The reviewer grant alone cannot unlock admin access.
2. Use `recruiter-<first eight UUID characters>@hireonyx.test` for the recruiter and `candidate-<first eight UUID characters>@hireonyx.test` for the candidate (role `seeker`). Use lowercase v4 UUIDs. These two reserved identifiers are login names, not additional delivery addresses. Keep the actual identifiers private and out of source control.
3. Configure the restricted backend with the owner-only mail settings and `STAGING_TEST_USERS` as a JSON object with the two keys `recruiter` and `candidate`, each mapped to the corresponding full UUID. Configure `STAGING_ADMIN_ID` with the nominated reviewer's UUID and generate `STAGING_ADMIN_KEY` independently in the hosting secret manager (32 or 64 random hexadecimal characters). Keep it stable and separate from all other keys. Leave `ADMIN_TOTP_SECRETS` empty or unset for this mode.
4. From a clean checkout, run `STAGING_COMMIT="$(git rev-parse HEAD)" VITE_BACKEND_URL=https://your-staging-api.onrender.com npm run build:staging` inside `frontend`. Compare the build in the staging banner with the API health response and the Render deployment. This enables the invitation screens, keeps the public deployment policy intact, and writes the staging CSP, SPA rewrites and indexing restrictions to `dist`. Upload only its contents to the isolated Vercel project. The site can be visited publicly. Indexing restrictions do not provide authentication.
5. In separate tabs open `/admin`, `/recruiter/onboarding` and `/dashboard`. Select **Set up password** and use a different password for each role. Each reset code is valid for ten minutes. The two test identities receive role-labelled messages at the same owner inbox. Confirm each mailbox separately after signing in.
6. For the first admin sign-in, request a new email challenge, enter its eight digits in the same tab and scan the QR directly in a TOTP app. Enter the current six-digit code within five minutes. The server will then refuse to show the key again, even after password resets. Locking the panel requires a new code for access. If the authenticator is lost, revoke the reviewer grant, invalidate sessions and provision a new isolated invitation with a fresh key after checking ownership. Do not erase audit events or weaken MFA.
7. Submit a fictional company request in the recruiter tab, approve it in the admin queue, then post and approve a new job. Use that same job for a candidate PDF application and status changes. Test jobs from unrelated recruiters cannot be managed from the invited recruiter account.

For production, omit every `STAGING_*` variable, build without `VITE_STAGING_ACCESS`, use a verified sending domain, and provision independent reviewer accounts and authenticator secrets as described in the [admin setup guide](DEVELOPMENT.md#set-up-the-separate-admin-panel).

## 5. Check costs and background work

| Service | Operational checks |
| --- | --- |
| [Render Free](https://render.com/docs/free) | One 512 MB web service draws from 750 free instance hours per workspace each month. Monitor the [Hobby allowances](https://render.com/pricing) of 5 GB outbound bandwidth and 500 [standard build minutes](https://render.com/docs/build-pipeline) per month. Overage charges can apply with a payment method. Without one, exhaustion can suspend services or block new builds. Local files disappear on restart. High outbound usage can suspend the service. Use Resend over HTTPS because common SMTP ports are blocked. |
| [Neon Object Storage](https://neon.com/docs/storage/overview) | Free includes 5 GB per project. The API stops reserving new uploads at 4,500,000,000 tracked bytes, including unfinished uploads and pending deletions. Other buckets and branches also use the project allowance. Monitor the dashboard. |
| [Railway Free](https://docs.railway.com/pricing/free-plan) | Current monthly usage credit is $5. One service is limited to 0.5 GB RAM and 1 vCPU. Check usage after normal traffic and after idling. When the credit runs out the service stops until reset or upgrade. |
| [Railway bucket](https://docs.railway.com/storage-buckets/billing) | The 10 GB-month allowance draws on the same credit. Service egress also uses credit. The API stops reserving new uploads at 9,000,000,000 tracked bytes including staging and pending deletion. It never evicts live files to make space. This guard cannot see unrelated objects or cap traffic charges. |
| [Neon Free](https://neon.com/docs/introduction/plans) | Monitor 1 GB database storage per project, 100 CU-hours and 5 GB public transfer per project per month. Check disk usage, backups, active hours and network transfer. A busy or frequently woken database can use up the allowance. |
| [Resend Free](https://resend.com/docs/knowledge-base/account-quotas-and-limits) | Monitor 100 emails per UTC day and 3,000 per month across all verification, recovery and application traffic. Leave paid overages disabled. If blocked, verification and password resets require a new request after service returns. |

Render Free sleeps after 15 minutes without incoming traffic. A cold start can take about a minute. The frontend allows 120 seconds by default for API requests to HTTPS subdomains of `onrender.com` and the public domain `hireonyx.vellnorth.com` and the invited staging domain `jobs.vellnorth.com`. It allows 40 seconds elsewhere. Explicit timeouts still apply. The API binds its port while it checks the database role. It answers with HTTP 503 until that check passes. Temporary connection errors get up to two retries. Configuration, permission and TLS failures keep the API closed. Set Render’s HTTP check to `/api/health`. After startup this lightweight check does not query the database.

During a real visit the frontend can wait for the API after a gateway error, loading page or connection failure. It shares the readiness request within the tab and retries a read just once. An initial write or download after ten minutes of inactivity waits for readiness first. Uploads, password requests, decisions and other writes are never automatically replayed. Logout and admin lock attempt immediate revocation. Check the dashboard before retrying any write with an uncertain result. There is no ongoing keep-alive. Opening the raw Render URL directly can still show a provider error before the server starts.

Job dates, review times, company renewals and recruiter charts use India Standard Time. The server retains the underlying instants. Session expiry and “minutes ago” still measure elapsed time.

Railway Free can sleep after 5–10 idle minutes.

The worker has no repeating idle query. Committed applications, status updates and withdrawals wake it. It schedules due work while running and checks on restart or resumed activity. Retries and physical file deletion may wait for the next request. Status remains available in the dashboard. Mail expires after twelve hours or five attempts. A Resend delay applies to one notice at a time. Check the account-wide quota before resuming a large backlog. A withdrawal immediately ends access through HireOnyx. Storage deletion retries with increasing delays up to daily. Review failed or overdue work after outages. Never assume a green health endpoint proves delivery or deletion.

```sql
SELECT pg_size_pretty(pg_database_size(current_database())) AS database_size;
SELECT phase, count(*), sum(byte_count) AS tracked_bytes,
       count(*) FILTER (WHERE due_at < now() - interval '5 minutes') AS overdue
FROM resume_objects GROUP BY phase;
SELECT kind, outcome, count(*),
       count(*) FILTER (WHERE due_at < now() - interval '5 minutes') AS overdue
FROM application_notices GROUP BY kind, outcome;
```

Compare tracked bytes with the private bucket dashboard. Investigate discrepancies before deleting anything. Check the providers' current limits and local data-handling requirements before launch. If demand exceeds a free plan, pause intake or make a separate hosting decision.

## 6. Approve the release

- [ ] Place the API behind HTTPS. Block caching of private responses. Enforce shared request limits across replicas, upload timeouts and body limits allowing a 5 MiB file plus bounded multipart overhead. The API permits one PDF upload or parsing operation and two downloads at once. Test a five-page scan under the actual memory limit. Keep authorization headers, codes, application bodies and PDF bytes out of proxy and application logs.
- [ ] Verify [strict PDF processing](PDF-ISOLATION.md) on the running host. Confirm a hard physical memory limit and protected host files, worker separation and network policy. CPU, address space, descriptor and socket checks alone cannot establish those properties. Review [OWASP's upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html).
- [ ] Set alerts for unusual downloads, access denials, privileged actions, failed mail, resource usage and database growth. Review dependencies and arrange an independent security assessment before collecting applicant data.
- [ ] Replace fictional-data and demo notices with accurate operator contact information, processing and retention terms, deletion and backup procedures, and an incident response process. Public review counts selected and rejected applications after 180 days. Automatic purge is blocked. Verify [report mode](OPERATIONS.md#production-mode-monitoring-and-retention) first. Decide how to provide an accessible alternative to image-only documents. Staff the recruiter, listing and safety queues.
- [ ] In staging, verify the [complete workflow](DEVELOPMENT.md#demonstrate-the-workflow) on an actual phone and desktop. Include one searchable PDF, one scan, a non-PDF rejection, applicant download, recruiter download, denial for another recruiter, revocation, withdrawal and restore testing. Do not rely on the health endpoint alone.
- [ ] Keep intake closed until the tested version, matching database grants, secrets and origins are in place. If the release fails, reconcile writes before restoring a compatible snapshot. Never blindly roll back to the text-only API against the PDF schema.
