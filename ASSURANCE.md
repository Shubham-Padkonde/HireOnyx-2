# Reviewer access and application privacy

**Internal automated QA · 23 December 2026.** The checks below use synthetic accounts, a loopback API, disposable PostgreSQL 17.12 databases and Node 24.24.0. The reference revision is `91a5221` plus [the new regression tests](backend/test/assurance.test.js). Independent security assessment and public release approval remain separate work.

**All 28 local tests passed with zero skips** across the seven files below. Three new cases cover reviewer access, data minimization and database grants. The other 25 cover authentication, permissions, review, reports, file withdrawal and notifications. This run used the reference PDF worker and simulated storage and mail delivery. Repeat the suite whenever its isolation settings or the deployment environment change.

## What the tests establish

| Control | Evidence |
| --- | --- |
| Hiring access follows the listing owner | Two recruiters have approval for the same company and post identical roles. An application to one listing stays out of the other recruiter's lists and counts. Even with a valid unlocked reviewer session, the colleague cannot read the applicant, change the decision, withdraw the submission or download the PDF. A reviewer with a seeker account cannot act as that applicant either. Denied requests never read the file bucket. The owner still receives the PDF. |
| Candidate information stays in the intended workflow | A candidate applies and files a safety report for the same job. Public job responses, reviewer queues and report history omit the candidate markers. The hiring list returns name and email, the hiring summary returns only job ID, status and submission time, and the authorized detail view includes the cover letter. |
| Background mail uses limited data | The test checks the exact fields on the receipt and status records. They include an application ID, status, delivery metadata and a 32-byte recipient digest. The [delivery worker](backend/src/services/notifications.js) checks the current verified address before sending. Treat these records as linkable personal data. |
| The API uses limited database writes | The test applies [runtime grants](backend/src/db/runtime-grants.sql) to a temporary role, then measures effective insert, update, delete and truncate privileges on five tables. The role can update an application's status and delete it for withdrawal. It cannot replace the applicant or file reference, add a reviewer, or truncate the tested tables. The transaction rolls back. |

### Reproduce the checks

Use a disposable **local** PostgreSQL cluster. Configure `TEST_DATABASE_URL` privately for a fresh loopback database whose name ends in `_test`. The grant tests need a superuser **inside that disposable cluster**. Do not use a service login, provider credentials or real applicant data. Start from the repository root with the backend dependencies installed, including optional packages.

```sh
cd backend
node --test --test-concurrency=1 \
  test/assurance.test.js test/access-policy.test.js test/admin.test.js \
  test/review.test.js test/reports.test.js test/submissions.test.js \
  test/notifications.test.js
```

Check the pass, fail and skip counts. Without a test database the integration cases skip. Without a local superuser the grant checks skip. The [test harness](backend/test/helpers.js) creates a fresh schema, applies the schema twice and drops it on completion. Discard the test cluster afterwards.

## Reviewer provisioning and conflicts

Use a dedicated, verified seeker account for each operator. The [owner grant script](backend/src/db/grant-reviewer.sql) enforces this. A separate local rehearsal ran the unmodified script with six synthetic inputs. Only the eligible seeker succeeded. A recruiter, a disabled account, an unverified account, a mismatched email and a duplicate grant were refused. Only the successful grant advanced the login session version.

The mixed-role regression fixture deliberately creates an exceptional historical grant directly in its test schema to verify that reviewer rights still give no access to another recruiter's candidates. Ordinary sign-up cannot grant staff rights. The updated [production preflight](backend/src/db/check-production.js) checks every grant for an active, verified seeker with matching email. Run it against the intended release environment as described in [Launch](LAUNCH.md).

For a count of unexpected grants, an authorized operator can run this query in a private read-only session. It returns no names, addresses or account IDs.

```sql
SELECT count(*) AS granted,
       count(*) FILTER (
         WHERE p.role IS DISTINCT FROM 'seeker'
            OR p.email IS DISTINCT FROM u.email
            OR u.verified_email IS DISTINCT FROM u.email
            OR u.disabled_at IS NOT NULL
       ) AS needs_review
FROM reviewers r
LEFT JOIN users u ON u.id = r.user_id
LEFT JOIN profiles p ON p.id = r.user_id;
```

A local check returned one grant and zero flags, then two grants and one flag after adding an exceptional fixture. Investigate every flag privately. Reconcile the full roster against authorized staff and confirm a distinct authenticator for each operator. Remove stale grants, invalidate sessions and retire old seeds using the [reviewer instructions](backend/src/db/runtime-grants.sql). A clean count alone cannot establish identity or independence.

The [review rules](backend/src/controllers/review.controller.js) check account ownership and pending report conflicts. Employer names and account IDs cannot establish a person's business relationships. Assign another reviewer when the operator has ties to a recruiter, employer, applicant or report. If no independent reviewer is available, leave the decision pending. Keep sensitive details out of free-text reports and decision notes.

## Evidence still needed for public intake

- Verify actual runtime permissions and account isolation on the intended deployment. Route-level ownership checks protect API callers. The service login can still read application data and must stay private.
- Verify host PDF containment, storage access, restore from a recoverable backup, deletion processing, monitored alerts and independent inbox delivery. Follow [Launch](LAUNCH.md), [Operations](OPERATIONS.md) and [Restore](RESTORE.md).
- Record credential rotation and reviewer enrollment privately. Arrange an independent assessment with written scope and retest the release candidate. Keep secrets, documents and account identifiers out of public evidence.
