# HireOnyx

HireOnyx is a technical hiring demo built with React 19, Express 5 and PostgreSQL. Use fictional identities, jobs and résumés. A recruiter submits a role, an independent reviewer checks hiring authority and approves the listing, and an applicant can compare skills before deciding whether to apply.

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

Start each package in a separate terminal.

```sh
npm run dev --prefix backend
npm run dev --prefix frontend
```

Open [localhost:5173](http://localhost:5173). The backend listens on port 5000 by default. The API uses a one-hour bearer session in tab memory. Refreshing clears the tab. Sign out revokes all sessions for the account on the server when the request succeeds.

## Demonstrate the workflow

1. Register three different fictional accounts with unique passwords and addresses under `example.test`. Choose recruiter for the employer, seeker for the applicant and either role for the separate reviewer.
2. As database owner, use the reviewer provisioning transaction in [runtime-grants.sql](backend/src/db/runtime-grants.sql) for the checked reviewer UUID and email. Verify exactly one row was inserted. Sign in again. The Review link appears only for provisioned reviewers.
3. Submit a role as recruiter. Its private preview appears in My jobs. The job stays pending even if the recruiter pauses and resumes it.
4. Sign in as the reviewer and open Review. For this fictional exercise simulate the two independent checks for mailbox control and hiring authority. Confirm the work email and record the checks, expand the role, read its content and approve or reject it. The demo does not send an email. Verification applies to the exact recruiter and company pair.
5. As seeker, open an approved, unpaused job. Optional keyword matching uses detected skills. Applying is separate. Import a fictional text PDF or paste text, inspect the preview and submit. Only text is stored with the application.
6. As the recruiter, open the applicant and update their status. Pause the job and check that a second applicant cannot apply. Revoking company access also removes recruiter access to existing applications for that company.

There are no shared passwords or automatically provisioned admins. The database records who made each review decision. A job owner cannot approve their own role, including when they have reviewer access.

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

The journey test drives React in jsdom through HTTP against the local Express API and PostgreSQL. It uses fictional accounts, no production services and no external AI requests. Pull requests run the checks with a disposable PostgreSQL service.
