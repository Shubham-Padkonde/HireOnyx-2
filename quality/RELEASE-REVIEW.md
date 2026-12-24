# Session and hiring workflow review

23 December 2026 · Baseline [9f73d0b](https://github.com/Shubham-Padkonde/HireOnyx-2/commit/9f73d0b9139ab43a120f83d0511ee68f0b5b74ec)

This review covers the combined React and Express site. The tests use a disposable database, fictional applicants and captured email. Public account checks are recorded separately on the pull request. The review uses third-party automated tools and internal code review. No independent organization has certified the application.

## What changed

| User action | Expected outcome | Regression evidence |
| --- | --- | --- |
| Leave a pending sign-in to reset a password, or leave registration for sign-in | The response cannot sign the visitor in on the new screen. Canceling a request cannot undo a registration already committed on the server. | [Sign-in](../frontend/test/restore.ui.test.jsx) and [registration](../frontend/test/signup.ui.test.jsx) |
| Lose a successful sign-in response after the server sets its cookie | Check only this attempt's session once. Never resend credentials. A failed check, different email or cancelled request leaves the visitor signed out. | [Interrupted response in Chromium](session.test.mjs) and [timeout and rejection cases](../frontend/test/restore.ui.test.jsx) |
| Sign in from a filtered job list or return to a protected queue | Restore valid filters for that role. Drop unrelated fields and unsupported destinations. | [Routing](../frontend/test/navigation.test.js) and [navigation](../frontend/test/navigation.ui.test.jsx) |
| Refresh with an active verification code or switch addresses during a reset | Continue verification in the restored session. Editing an address does not restart its delivery allowance. The server enforces the cooldown across page reloads. | [Verification](../frontend/test/verification.ui.test.jsx) and [reset](../frontend/test/recovery.ui.test.jsx) |
| Decide from two open recruiter tabs | The first status change wins. A stale decision returns a conflict, refreshes the list and queues no additional email. The recruiter must reopen the record. | [Database and mail](../backend/test/notifications.test.js) and [dialog](../frontend/test/recruiter.ui.test.jsx) |
| Replace the HTTP server during a session | An unexpired session on the same origin survives with the same database and signing key. Logout remains effective. A stalled response is disconnected at the shutdown deadline. | [Session](../backend/test/browser-session.test.js) and [shutdown](../backend/test/startup.test.js) |
| The PDF process is terminated while handling an upload | Return a temporary service error. Keep the isolation, size and time limits. Never retry the write automatically. | [Process termination](../backend/test/pdf-process.test.js) and [upload response](../backend/test/pdf-isolation.test.js) |

The sign-in regression failed on the original implementation. A delayed response still populated the in-memory credential after the password recovery page appeared. The form now cancels in-flight work on unmount, and the provider checks cancellation before accepting the response. No password, verification code or bearer token is added to browser storage.

The sign-out listener also attaches before the account controls become interactive. During local review an immediate sign-out after a second login could otherwise miss the broadcast. Server-side revocation remains authoritative.

### Interrupted sign-in

One public sign-in timed out. A subsequent sign-in succeeded. The available service logs did not establish a cause. The regression test simulates one recoverable case by dropping a real local login response body while preserving its cookie. It does not establish that the public timeout occurred at that point.

Render readiness keeps its original cold-start allowance. Once the login is sent, the client limits the response wait to 30 seconds. If the result is uncertain, a single session check has a 12-second deadline and uses the new tab selector. An explicit rejection, including an unreadable HTTP error response, never initiates this check. Recovery requires a server-confirmed session for the same email. If the cookie never arrived, the user must initiate another sign-in. Signup, password changes, applications and verification codes are never replayed by this flow.

### Recruiter update contract

Send the displayed status as `expectedStatus` alongside the requested `status`. An authorized update locks the application row and compares the current value in the same SQL statement. A mismatch returns HTTP 409 and code `APPLICATION_CHANGED`. A previous browser version sending an Origin header without the precondition gets HTTP 428 and a refresh instruction. Legacy API clients that omit both fields of context must adopt the precondition for this protection. Ownership and approved job checks apply independently of Origin.

This compares the current status. It cannot distinguish a status that changed away and back in the interim. Check the current record before repeating an interrupted write. A connection loss cannot establish whether the server committed it.

## How to repeat the review

1. Install the [backend and frontend dependencies](../DEVELOPMENT.md#run-locally), then run `npm ci --prefix quality --ignore-scripts` from the repository root. Use a new local PostgreSQL database whose name ends in `_test`. Never point the tests at Render or an existing project.
2. Run the [release workflow](../.github/workflows/checks.yml) or its individual commands. In particular, use the [public Chromium test](session.test.mjs) with the compiled frontend and real loopback API. Inspect pass, skip and failure counts. Keep the real sign-in check distinct from the layout fixtures.
3. Review the [account and application controls](../ASSURANCE.md), including scoped reviewer access, owner-only applicant access, minimal mail records and database grants. Consult the [OWASP session management guidance](https://cheatsheetseries.owasp.org/cheatsheets/Session_Management_Cheat_Sheet.html) and [ASVS](https://owasp.org/www-project-application-security-verification-standard/) for a broader independent assessment.

### Five checks chosen for this stack

| Project | Review focus |
| --- | --- |
| [Playwright](https://github.com/microsoft/playwright) | Real reloads, route transitions, browser cookie policy, logout and the administrator lock. A static check alone cannot prove these behaviors. |
| [ESLint](https://github.com/eslint/eslint) | Enforce the repository's React, DOM rendering and backend policies. The backend includes [security rules](https://github.com/eslint-community/eslint-plugin-security). |
| [Oxlint](https://github.com/oxc-project/oxc) | Review promise handling, correctness, shadowing and suspicious patterns in application code. |
| [React Doctor](https://github.com/millionco/react-doctor) | Review lifecycle, labeling, loading state and component complexity. Verify findings against actual elements and cleanup behavior. |
| [Knip](https://github.com/webpro-nl/knip) | Check unused files, imports and declarations against actual entry points, including test runners, CommonJS routes and CSS imports. |

Additional review used [jscpd](https://github.com/kucherenko/jscpd) for duplication, [detect-secrets](https://github.com/Yelp/detect-secrets) with online verification disabled for tracked files, and [Bandit](https://github.com/PyCQA/bandit) for Python. Keep scanner reports private. Review locations without printing matched values. These checks cannot establish authorship, prove that historical secrets were rotated or replace a third-party assessment.

### Findings requiring judgment

- React Doctor flagged the job form's placeholders. The shared field component renders a linked label. The Resume download releases its object URL after initiating the download. The history handler uses a synchronous update to clear the private view before a browser snapshot. Keep the corresponding behavior under test.
- Knip flagged CSS fonts and CommonJS exports. Verify import and route registrations before deleting either. Oxlint and React Doctor also flag control flow and complexity that warrant incremental refactoring.
- The Python scanner flagged the PDF worker's process replacement. The caller supplies the current Node executable and fixed worker arguments. The Linux launcher applies resource and socket restrictions before replacing itself. This checks a different boundary from host filesystem isolation, cgroups and provider network policy.
- Scan results included local database fixtures, example configuration, test credentials, validation literals and a pinned file checksum. No credential was tested against an external service. This review covers the tracked working tree, not provider secrets, commit history or private deployment logs.
