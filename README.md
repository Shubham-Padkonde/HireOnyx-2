# HireOnyx

HireOnyx is a hiring platform built with React 19, Express 5 and PostgreSQL. A recruiter confirms their email and requests permission for a specific company. An administrator checks hiring authority and reviews each job separately. Candidates confirm their own address before comparing skills, applying or reporting a listing. They can view and withdraw their own submissions even after a job closes.

[Security and reliability review](AUDIT.md) · [Before going live](LAUNCH.md) · [Review findings and rollout checklist](REVIEW.md) · [Database schema](backend/src/db/schema.sql) · [Restricted database role](backend/src/db/runtime-grants.sql)

[Operations and retention](OPERATIONS.md) · [Recovery and load testing](RESTORE.md) · [Password screening](backend/PASSWORD_SCREENING.md)

[PDF worker requirements](PDF-ISOLATION.md) · [Reviewer and privacy tests](ASSURANCE.md)

The public single-service entry point runs document processing under a strict Linux profile. Its preflight requires an unprivileged Node 24 runtime, system Python 3 and libseccomp. Verify those on the intended host before switching traffic. The application code remains JavaScript. The small Python launcher applies the kernel restrictions before starting the Node worker.

Company verification expires after 180 days. Renewing it requires new listing reviews. Candidates must read the current version before submitting a PDF or a report. If the listing changes, review the new terms before submitting again.

The regular frontend build contains public registration and recruiter onboarding. The separate invited build uses an operator-controlled inbox, fictional records and a visible staging notice. Keep its database, accounts and private storage isolated. [Check the public deployment](LAUNCH.md#public-release-checks) before accepting real applications.

## Run locally

Use Node.js 24, npm and a dedicated PostgreSQL 14+ database. Use separate databases for development and tests. Install both packages from the repository root.

```sh
npm ci --prefix backend
npm ci --prefix frontend
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
openssl rand -hex 32
openssl rand -hex 32
```

Use the first random value for `JWT_SECRET` and the second for `RESUME_ENCRYPTION_KEY` in `backend/.env`. Keep the PDF key stable and back it up securely outside the database. Losing it makes saved PDFs unreadable. Set `DATABASE_URL` to the API login's PostgreSQL URL. Keep the signing secret, PostgreSQL credentials and any AI keys on the server. Only the public API origin belongs in `frontend/.env`.

Create the database with an owner account. Configure a private [PostgreSQL service and password file](LAUNCH.md#3-apply-database-changes-and-grant-access) for the owner connection named `hireonyx_target`. Apply the schema, provision the restricted roles following the comments in [runtime-grants.sql](backend/src/db/runtime-grants.sql), then grant access.

```sh
psql -X --no-password --dbname=service=hireonyx_target -v ON_ERROR_STOP=1 -f backend/src/db/schema.sql
# After creating hireonyx_runtime and hireonyx_api as described in runtime-grants.sql
psql -X --no-password --dbname=service=hireonyx_target -v ON_ERROR_STOP=1 -f backend/src/db/runtime-grants.sql
```

A running API also requires a dedicated private bucket. For Render Free staging use `RESUME_PROVIDER=neon` with Neon Object Storage. For a Railway bucket use `RESUME_PROVIDER=railway`. Map the five S3 settings into the backend `RESUME_` variables in the [hosting checklist](LAUNCH.md#2-configure-the-server). Use a separate development bucket for manual development. The test suite uses disposable in-memory storage and a loopback S3 fixture without any cloud keys.

Use the [transactional email setup](#transactional-email) below for interactive verification and recovery. The automated checks use an isolated mailbox and require no Resend credentials, SMTP account or admin secrets.

Start each package in a separate terminal.

```sh
npm run dev --prefix backend
npm run dev --prefix frontend
```

Open [localhost:5173](http://localhost:5173). The backend listens on port 5000 by default. Sign-in lasts at most one hour. A refresh restores the original session after a server check, clears unsaved drafts and locks any open reviewer tools. See [session checks](quality/SESSION.md) for cookie requirements and failure cases. Use **Sign out** before leaving a shared device. Successful sign-out and password changes revoke all active logins for that account. Use **Account** to change a password with the current password. New passwords need at least 15 characters and at most 72 UTF-8 bytes. Choose a unique password. New passwords are checked locally for normalized length, account names, repetition and a maintained common-password baseline. Sign-in allows ten attempts per account in five minutes across API processes. A successful login, password change or completed reset clears the count.

## Free staging

Use a separate Vercel preview, one Render Free web service in a workspace without a payment method, and a dedicated Neon Free project for PostgreSQL and private storage. Use fictional records and a new signing secret and PDF key. Follow the [staging checklist](LAUNCH.md#2-configure-the-server) for branch selection, service settings, quotas and `npm run check:hosting --prefix backend`. An idle Render service can take about a minute to wake. Check the current application status before retrying a timed-out submission.

## Transactional email

HireOnyx sends text-only account and application messages through the [Resend HTTPS API](https://resend.com/docs/api-reference/emails/send-email). No SMS service, browser SDK, public API key or separate OTP provider is needed.

**Owner-only staging.** Use a separate Resend sending key, `EMAIL_PROVIDER=resend`, `RESEND_FROM=onboarding@resend.dev` and `STAGING_EMAIL_TO` set to the exact lowercase address of the Resend account. Only that inbox can receive test mail. The optional [invited staging accounts](LAUNCH.md#invited-staging-accounts) give that tester a distinct admin, recruiter and candidate sign-in. Only the two operator-created test identifiers can share this inbox. Real third-party addresses are rejected. Never use one person's inbox to verify someone else's account.

See the [custom domain instructions](LAUNCH.md#optional-custom-domain-for-invited-staging) to add an HTTPS alias or a verified sender while keeping the same single inbox.

**Verified-domain delivery**

1. In [Resend Domains](https://resend.com/domains), add a domain or subdomain you control. Publish the exact DNS records provided by Resend, then wait for verification. The [resend.dev test sender](https://resend.com/docs/knowledge-base/403-error-resend-dev-domain) is restricted to your own account address.
2. In [API Keys](https://resend.com/api-keys), create a sending-only key restricted to the verified domain. Use separate keys per environment. Never commit the key or put it in a Vite variable.
3. Remove every `STAGING_*` setting and `VITE_STAGING_ACCESS` for normal production or SMTP delivery. A blank value is invalid. Configure the backend secrets below. Use a single sender address such as `no-reply@mail.example.com` on your verified domain. Set `FRONTEND_URL` to the exact public app origin, since status messages link to its dashboard. Use HTTPS outside local development.

```dotenv
EMAIL_PROVIDER=resend
RESEND_API_KEY=
RESEND_FROM=
```

4. Apply the current schema and grants as above. Restart the API. The normal `npm start --prefix backend` command includes the notification worker. A commit wakes the worker. It schedules only pending deadlines and releases idle connections. Sleeping hosts can delay retries and deletion. Startup and resumed traffic recover due work. No additional process or scheduled task is required. Test against controlled staging inboxes using the [release checklist](REVIEW.md#email-acceptance-checks).
5. **Existing SMTP deployments** can instead set `EMAIL_PROVIDER=smtp` and supply `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM`. Use a qualified hostname and a valid certificate. Port 465 uses implicit TLS and 587 requires STARTTLS. With no explicit provider, an existing SMTP setup remains supported when both Resend settings are empty. A Resend error never triggers a fallback to a different provider.

### Verification and account recovery

- New users choose a role and request an eight-digit code from **Create account**. They enter the code in the same tab with a name and password. No account or session exists until verification succeeds. A request stores only keyed digests, an opaque request ID, times and an attempt count. New and existing addresses receive the same response. Only a confirmed address can receive an account conflict.
- The code expires after ten minutes. A replacement invalidates the previous code. There are five attempts per code and five sends per rolling hour, at least a minute apart, across roles for one address. PostgreSQL also limits new-registration sends to 50 per UTC day by default. The separate password recovery and application queues share the provider quota. A quota is not a guarantee of delivery.
- A candidate can browse before verification. Applying, reporting, PDF uploads and matching require a verified address. A candidate who started from a job returns there after verification. Users with older accounts must confirm their address if no matching verification exists. Existing applications remain accessible.
- From **Sign in → Forgot password?**, request a separate reset code. The response does not disclose whether a mailbox has an eligible account. Enter the latest code and choose a different password. The same code lifetime and quotas apply. A reset ends all active sessions, requests a security email and requires a fresh login. It does not confirm the address, restore suspended access or replace an administrator’s authenticator.

### Application receipts and updates

PostgreSQL queues a receipt in the same transaction as the application and queues the latest decision when its status changes. Repeating the same status does not send another email. Rapid changes may be combined. Messages contain the submission timestamp, a dashboard link and, for updates, the status. They omit Resume text, cover letters, recruiter-supplied text and attachments. Check **My Applications** for current information even when email is delayed.

A mail outage does not undo an application or hiring decision. Each event is attempted at most five times within twelve hours. Resend can extend the delay for an individual notice by returning a numeric Retry-After value. Retries use the same [Resend idempotency key](https://resend.com/docs/dashboard/emails/idempotency-keys). Withdrawing an application cancels pending notices. A message already handed to a provider cannot be recalled.

## Set up the separate admin panel

For the first reviewer on a new restricted single-service deployment, follow [one-time authenticator pairing](LAUNCH.md#pair-the-first-reviewer-on-the-restricted-single-service-build). For additional reviewers or manual provisioning, use the procedure below. Never configure both methods for the same UUID.

1. Register a dedicated operator account with a unique password. Use the seeker role and complete mailbox verification. Only the database owner provisions reviewers. Confirm the account owner, mailbox and UUID independently before granting access.
2. In a private environment, generate a distinct 20-byte random seed for each operator. For example, from `backend` use `node -e "console.log(new (require('otpauth').Secret)({size:20}).base32)"` in an unrecorded terminal. Enroll this value privately in the operator’s authenticator app using time-based codes, SHA-1, six digits and a 30-second period.
3. Store `ADMIN_TOTP_SECRETS` in the backend secret manager as a JSON object mapping lowercase account UUIDs to their unique 32-character uppercase Base32 seeds. The shape is `{"<operator UUID>":"<private Base32 seed>"}`. Keep clocks synchronized. Restart every API instance with the same settings. An empty map disables unlock. Keep seeds out of Git, browser builds, tickets and logs.
4. As database owner, use [grant-reviewer.sql](backend/src/db/grant-reviewer.sql) following the [launch checklist](LAUNCH.md#3-apply-database-changes-and-grant-access). This signs the reviewer out of all existing sessions. Sign in again, open [Admin locally](http://localhost:5173/admin), and enter a fresh authenticator code. A normal signup cannot select an admin role.
5. Use **Lock admin** before stepping away. A new unlock replaces the previous one and access lasts at most ten minutes. Leaving the panel drops local access and requests a server lock. If a device is lost, remove the grant using the [owner transaction](backend/src/db/runtime-grants.sql) and retire its seed immediately. Verify identity again before enrollment with a new seed.

## Demonstrate the workflow

1. Choose **Post a job**, use a recruiter mailbox you control and select **Send verification code**. Finish registration with the latest code, a name and a unique password. A new recruiter should land on company verification without receiving posting privileges.
2. Request a company using its name, your position, an HTTPS website and fictional supporting text. Never upload identity documents. The recruiter can see the pending request. The API and database refuse job creation for an unapproved company.
3. In **Admin → Recruiters**, independently check hiring authority with a known company contact. Treat the submitted URL and explanation as untrusted claims. The code confirms access to the inbox only. Approve, or reject with a reason and allow resubmission. Verification applies only to this account and company.
4. As the recruiter, submit a job for that approved company. Check **My jobs** for the private preview. In **Admin → Jobs**, read the full listing and approve or reject it. The recruiter cannot approve their own work. Only approved, open listings with valid employer access appear to seekers. Resubmitted content starts a fresh review. A role with existing applications cannot be repurposed.
5. As a separate seeker, verify the email address, compare skills if desired, attach a fictional Resume PDF and check the file name before submitting. Download the processed copy from **My Applications**. The authorized recruiter can read that application and update its status. Pause the role and confirm that it no longer accepts applications.
6. Resume the job and use **Report job** as a seeker. In **Admin → Reports**, investigate the concern, dismiss it with a private reason or remove the listing with a recruiter-visible reason. Never identify the reporter in a decision. Reporting alone cannot hide a listing. Use a different admin for conflicts of interest.
7. Revoke a company or disable a recruiter under **Recruiters**. Public access to affected jobs and recruiter access to the associated applications end. Re-enabling sign-in leaves prior approvals revoked. Review **History** for decisions and recent access events.
8. As the applicant, open **My Applications**, view the submission and confirm withdrawal. Withdrawal removes the application, cuts off new downloads and queues private file deletion, even when the job has closed. A fresh application is possible if the listing is open again. Already-made copies and backups may remain.

## Resume PDFs

New applications require a single unlocked PDF, up to 5 MiB and five pages. Scans are supported. The optional cover letter remains separate. The browser sends multipart form data with `job_id`, `resume` and optionally `cover_letter` only on submission. The server rejects text-only and mixed Resume submissions.

The renderer creates a fresh PDF of page images, discarding the source, metadata, embedded files, active content and links. The resulting copy has no selectable text or accessibility tags. Put working contact details in the account and check the copy for rendering problems. The API encrypts the copy with AES-256-GCM, bound to the application, applicant and job. A private Neon or Railway bucket holds the encrypted bytes under a random name. PostgreSQL tracks access, an opaque reference, size and cleanup state. Existing inline PDFs can be [migrated with verification](LAUNCH.md#3-apply-database-changes-and-grant-access). The application encrypts only the Resume PDF. Previously submitted text remains readable on its original application. Withdrawal removes that row.

The bearer-authenticated route `GET /api/applications/:id/resume` returns an attachment to the applicant or to the authorized recruiter for that approved listing. The owner can still download their submission if the listing closes. A pause retains recruiter access to prior applicants. Revoking the listing or employer approval ends that access. Reviewer status grants no special file access. Never expose this route through a public cache.

## Matching and privacy

Optional matching is independent of applying. Its searchable PDF parser returns only recognized skills and discards the document. Keyword match is the share of distinct required skill names detected in a Resume. A job requiring React and CSS scores 50% for React alone. A genuine zero is visible. Empty requirements have no score. The Jobs page compares only the visible page. This is a limited vocabulary comparison and cannot measure competence.

External scoring is disabled by default. To enable it, configure a provider spending cap, review provider data handling, and set `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` and a positive integer `OPENROUTER_DAILY_CALL_LIMIT` (maximum 1,000). Require a model that supports the strict response schema. Select **ZDR only** in [OpenRouter settings](https://openrouter.ai/docs/guides/features/zdr), disable prompt logging and verify the chosen provider's retention terms. The per-request routing flag alone may allow safety retention. Use the same configuration across replicas. Each comparison requires the applicant to click **Share skills for this job only**. Only recognized skill names are sent in a data message. Free-form text stays out of the model request. Matching scores never set application status or appear in recruiter reports.

A valid model estimate contributes 60% and keyword overlap contributes 40%, rounded to an integer. A simulated 90 with 50% overlap gives 74%. If the model is unavailable, over budget or returns invalid data, the UI identifies the keyword result. See [the matching tests](backend/test/matching.test.js).

## Reproduce the checks

Set `TEST_DATABASE_URL` in the shell to an empty, dedicated database with a name ending in `_test`, for example `postgresql://localhost/hireonyx_test`. The test account must be able to create schemas. One grants rehearsal also needs a disposable local superuser cluster, as used in CI. It skips on restricted test accounts. Never grant elevated permissions to the API. The suite uses random schemas and removes them on completion. The backend unit command alone skips database cases when this variable is absent. The full workflow command requires it.

```sh
npm test --prefix backend
npm test --prefix frontend
npm run test:journey --prefix backend
npm run lint --prefix frontend
npm run build --prefix frontend
npm audit --prefix backend
npm audit --prefix frontend
```

The journey test drives React in jsdom through HTTP against the local Express API and PostgreSQL. It uses temporary authenticator seeds and an isolated mailbox to exercise recruiter and candidate verification, company and job decisions, submission and update emails, reporting, removal, withdrawal, password change and recovery. It contacts no production services or external AI providers. Pull requests run the checks with a disposable PostgreSQL service.
