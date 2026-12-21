# HireOnyx

HireOnyx is a technical hiring demo built with React 19, Express 5 and PostgreSQL. Use a controlled test inbox and fictional profiles, jobs and résumés. A recruiter confirms their email and requests permission for a specific company. An administrator checks hiring authority and reviews each job separately. Applicants can compare skills, apply, report a listing and withdraw an application.

[Review findings and rollout checklist](REVIEW.md) · [Database schema](backend/src/db/schema.sql) · [Restricted database role](backend/src/db/runtime-grants.sql)

## Run locally

Use Node.js 24, npm and a dedicated PostgreSQL 14+ database. Use separate databases for development and tests. Install both packages from the repository root.

```sh
npm ci --prefix backend
npm ci --prefix frontend
cp backend/.env.example backend/.env
cp frontend/.env.example frontend/.env
openssl rand -hex 32
```

Set `JWT_SECRET` in `backend/.env` to the newly generated value. Set `DATABASE_URL` to the API login's PostgreSQL URL. Keep the signing secret, PostgreSQL credentials and any AI keys on the server. Only the public API origin belongs in `frontend/.env`.

Create the database with an owner account. Set the shell variable `ADMIN_DATABASE_URL` to its URL for setup. Apply the schema, provision the restricted roles following the comments in [runtime-grants.sql](backend/src/db/runtime-grants.sql), then grant access.

```sh
psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/src/db/schema.sql
# After creating hireonyx_runtime and hireonyx_api as described in runtime-grants.sql
psql "$ADMIN_DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/src/db/runtime-grants.sql
```

For interactive recruiter onboarding, set `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` and `SMTP_FROM` on the backend. Use a private test inbox or mail sink, a fully qualified server hostname, authenticated SMTP and a trusted certificate. Port 465 uses implicit TLS. Port 587 requires STARTTLS. The server sends only to the account address. Missing configuration prevents delivery. The automated journey below runs without SMTP or admin secrets.

Start each package in a separate terminal.

```sh
npm run dev --prefix backend
npm run dev --prefix frontend
```

Open [localhost:5173](http://localhost:5173). The backend listens on port 5000 by default. The API uses a one-hour bearer session in tab memory. Refreshing clears the tab. Successful sign-out and password changes revoke all active logins for that account. Use **Account** to change a password with the current password. New passwords need at least 15 characters and at most 72 UTF-8 bytes.

## Set up the separate admin panel

1. Register a dedicated operator account with a unique password. A seeker account works for this. Only the database owner provisions reviewers. Confirm the account owner, mailbox and UUID independently before granting access.
2. In a private environment, generate a distinct 20-byte random seed for each operator. For example, from `backend` use `node -e "console.log(new (require('otpauth').Secret)({size:20}).base32)"` in an unrecorded terminal. Enroll this value privately in the operator’s authenticator app using time-based codes, SHA-1, six digits and a 30-second period.
3. Store `ADMIN_TOTP_SECRETS` in the backend secret manager as a JSON object mapping lowercase account UUIDs to their unique 32-character uppercase Base32 seeds. The shape is `{"<operator UUID>":"<private Base32 seed>"}`. Keep clocks synchronized. Restart every API instance with the same settings. An empty map disables unlock. Keep seeds out of Git, browser builds, tickets and logs.
4. Run the owner-only provisioning transaction in [runtime-grants.sql](backend/src/db/runtime-grants.sql) with the verified UUID and email. Check that exactly one row is inserted. Sign in again, open [Admin locally](http://localhost:5173/admin), and enter a fresh authenticator code. A normal signup cannot select an admin role.
5. Use **Lock admin** before stepping away. A new unlock replaces the previous one and access lasts at most ten minutes. Leaving the panel drops local access and requests a server lock. If a device is lost, remove the grant using the owner transaction and retire its seed immediately. Verify identity again before enrollment with a new seed.

## Demonstrate the workflow

1. Register a recruiter with a test address you control. Open **Verify account** and request the eight-digit email code. Enter the latest code in the same signed-in tab within ten minutes. The API allows five attempts per code, one send per minute and five sends per rolling hour.
2. Request a company using its name, your position, an HTTPS website and fictional supporting text. Never upload identity documents. The recruiter can see the pending request. The API and database refuse job creation for an unapproved company.
3. In **Admin → Recruiters**, independently check hiring authority with a known company contact. Treat the submitted URL and explanation as untrusted claims. The code confirms access to the inbox only. Approve, or reject with a reason and allow resubmission. Verification applies only to this account and company.
4. As the recruiter, submit a job for that approved company. Check **My jobs** for the private preview. In **Admin → Jobs**, read the full listing and approve or reject it. The recruiter cannot approve their own work. Only approved, open listings with valid employer access appear to seekers. Resubmitted content starts a fresh review. A role with existing applications cannot be repurposed.
5. As a separate seeker, compare skills if desired, import a fictional text PDF or paste text and review the application before submitting. The authorized recruiter can read that application and update its status. Pause the role and confirm that it no longer accepts applications.
6. Resume the job and use **Report job** as a seeker. In **Admin → Reports**, investigate the concern, dismiss it with a private reason or remove the listing with a recruiter-visible reason. Never identify the reporter in a decision. Reporting alone cannot hide a listing. Use a different admin for conflicts of interest.
7. Revoke a company or disable a recruiter under **Recruiters**. Public access to affected jobs and recruiter access to the associated applications end. Re-enabling sign-in leaves prior approvals revoked. Review **History** for decisions and recent access events.
8. As the applicant, open **My Applications**, view the submission and confirm withdrawal. Withdrawal deletes the application from the active database even when the job has closed. A fresh application is possible if the listing is open again. Already-made copies and backups may remain.

## Matching and privacy

Keyword match is the share of distinct required skill names detected in a résumé. A job requiring React and CSS scores 50% for React alone. A genuine zero is visible. Empty requirements have no score. The Jobs page compares only the visible page. This is a limited vocabulary comparison and cannot measure competence.

External scoring is disabled by default. To enable it, configure a provider spending cap, review provider data handling, and set `OPENROUTER_API_KEY`, `OPENROUTER_MODEL` and a positive integer `OPENROUTER_DAILY_CALL_LIMIT` (maximum 1,000). Use the same configuration across replicas. Each comparison requires the applicant to click **Share skills for this job only**. Only recognized skill names are sent in a data message. Free-form text stays out of the model request. Matching scores never set application status or appear in recruiter reports.

A valid model estimate contributes 60% and keyword overlap contributes 40%, rounded to an integer. A simulated 90 with 50% overlap gives 74%. If the model is unavailable, over budget or returns invalid data, the UI identifies the keyword result. See [the matching tests](backend/test/matching.test.js).

## Reproduce the checks

Set `TEST_DATABASE_URL` in the shell to an empty, dedicated database with a name ending in `_test`, for example `postgresql://localhost/hireonyx_test`. The test account must be able to create schemas. The suite uses random schemas and removes them on completion. The backend unit command alone skips database cases when this variable is absent. The full workflow command requires it.

```sh
npm test --prefix backend
npm test --prefix frontend
npm run test:journey --prefix backend
npm run lint --prefix frontend
npm run build --prefix frontend
npm audit --prefix backend
npm audit --prefix frontend
```

The journey test drives React in jsdom through HTTP against the local Express API and PostgreSQL. It captures an actual verification message in a temporary test inbox, uses temporary authenticator seeds and exercises company and job decisions, application review, reporting, removal and withdrawal. It contacts no production services or external AI providers. Pull requests run the checks with a disposable PostgreSQL service.
