<a name="hireonyx"></a>
<a href="https://hireonyx.vellnorth.com/"><img src="docs/artwork/summit.svg" width="100%" alt="HireOnyx — From first look to final decision."></a>

<p align="center">
  <a href="https://hireonyx.vellnorth.com/jobs"><strong>Browse jobs</strong></a>
  &nbsp; · &nbsp;
  <a href="https://hireonyx.vellnorth.com/locations">Explore cities</a>
  &nbsp; · &nbsp;
  <a href="https://hireonyx.vellnorth.com/post-job">Post a job</a>
  &nbsp; · &nbsp;
  <a href="DEVELOPMENT.md">Developer guide</a>
</p>

**HireOnyx** is a hiring platform where candidates can see who’s hiring, save roles privately and track their applications. Reviewers check a recruiter’s authority to hire for a company, then review each job separately.

## What if the salary changes while you apply?

<picture>
  <source media="(max-width: 600px)" srcset="docs/artwork/listing-mobile.svg">
  <img src="docs/artwork/listing-revision.svg" width="100%" alt="Example of a monthly salary changing from ₹45,000 to ₹35,000. The old submission stops so the candidate can review the revised terms.">
</picture>

You open a role at ₹45,000 a month. While you’re attaching your Resume, a revised listing goes live at ₹35,000. **Your application stays unsent.** HireOnyx clears the old draft and offers **Review updated job**. You decide whether to start again.

The [application form](frontend/src/components/applications/ApplyModal.jsx) sends the version you read. The [API](backend/src/controllers/applications.controller.js) checks it before processing the PDF. [PostgreSQL](backend/src/db/schema.sql) checks it again before saving. The [regression test](backend/test/listing-consent.test.js) changes the terms mid-upload and verifies that neither an application nor a receipt is created.

## Who does what?

| Workspace | What you can do |
| --- | --- |
| **Candidate** | Search by city, save a shortlist and compare skills privately. In **My Applications**, check decisions, download your submitted copy or withdraw even after the role closes. |
| **Recruiter** | Verify your email, request access for a company and submit a listing for review. Pause hiring without losing track of previous applicants. |
| **Admin** | Check hiring authority, review listings and investigate reports. Revoke access when needed and revisit decisions in the review history. |

**Where you apply matters.** Listings marked **Apply on employer site** open the company’s own application page. The employer handles those submissions. Only applications submitted through HireOnyx appear in your dashboard.

### Who can read a Resume?

The applicant and the authorized recruiter for that listing can download the processed PDF. Admin access alone gives no download rights. Withdrawal blocks new downloads and queues the stored file for deletion. Copies someone already downloaded may remain.

[How PDF processing works](DEVELOPMENT.md#resume-pdfs) · [How optional matching works](DEVELOPMENT.md#matching-and-privacy) · [Privacy notice](https://hireonyx.vellnorth.com/privacy)

## Run it locally

The [React 19 frontend](frontend/src) talks to an [Express 5 API](backend/src). PostgreSQL stores listings, decisions and application records. A private object store holds encrypted Resume PDFs.

### Check the frontend

Use the [pinned Node.js version](.node-version) and npm. From the repository root, install the locked dependencies and run the frontend checks. No cloud credentials are required.

```sh
npm ci --prefix backend
npm ci --prefix frontend
npm run lint --prefix frontend
npm test --prefix frontend
VITE_BACKEND_URL=http://localhost:5000 npm run build --prefix frontend
```

### Test the full hiring flow

Create an empty, disposable local PostgreSQL 14+ database ending in `_test`. The test role needs permission to create schemas. With a local database named `hireonyx_test`, run the following in the same shell.

```sh
export TEST_DATABASE_URL=postgresql://localhost/hireonyx_test
npm test --prefix backend
npm run test:journey --prefix backend
```

The [journey test](backend/test/journey.js) runs the React interface against Express and PostgreSQL with a test mailbox and fictional accounts. It covers verification, approval, submission, status emails, reporting and withdrawal.

For an interactive session, follow [local setup](DEVELOPMENT.md#run-locally) to configure a separate development database, private storage and email. Then [walk through all three roles](DEVELOPMENT.md#demonstrate-the-workflow).

## Engineering guide

<a name="run-locally"></a>
<a name="reproduce-the-checks"></a>
<a name="demonstrate-the-workflow"></a>
<a name="transactional-email"></a>
<a name="verification-and-account-recovery"></a>
<a name="application-receipts-and-updates"></a>
<a name="set-up-the-separate-admin-panel"></a>
<a name="resume-pdfs"></a>
<a name="matching-and-privacy"></a>
<a name="free-staging"></a>

| Task | Start here |
| --- | --- |
| Set up a workspace | [Local setup](DEVELOPMENT.md#run-locally) · [Admin access](DEVELOPMENT.md#set-up-the-separate-admin-panel) · [Email](DEVELOPMENT.md#transactional-email) |
| Check a change | [Reproduce the checks](DEVELOPMENT.md#reproduce-the-checks) · [Session tests](quality/SESSION.md) · [GitHub Actions](https://github.com/Shubham-Padkonde/HireOnyx-2/actions) |
| Review data access | [Security review](AUDIT.md) · [Database grants](backend/src/db/runtime-grants.sql) · [PDF isolation](PDF-ISOLATION.md) · [Privacy tests](ASSURANCE.md) |
| Ship a release | [Invited staging](DEVELOPMENT.md#free-staging) · [Release checklist](REVIEW.md) · [Public launch](LAUNCH.md#public-release-checks) |
| Prepare the next release | [Migration and observability](operations/README.md) · [Replicas](operations/scale/README.md) · [Independent backup](operations/backup/README.md) · [Rollback](operations/rollout/README.md) |
| Operate the service | [Retention and maintenance](OPERATIONS.md) · [Recovery drills](RESTORE.md) · [Password screening](backend/PASSWORD_SCREENING.md) |

<p align="center">
  <a href="https://hireonyx.vellnorth.com/"><img src="frontend/public/favicon.svg" alt="HireOnyx" width="38" height="38"></a>
  <br>
  <a href="https://hireonyx.vellnorth.com/">hireonyx.vellnorth.com</a>
</p>
