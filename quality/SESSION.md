# Refreshing a signed-in HireOnyx tab

On the previous build, refreshing any dashboard discarded the only copy of the API token. The router saw a guest and went to sign-in. The regression was reproduced on the candidate, recruiter and administrator routes of `1d79722`.

## What someone using the site should see

| Action | Result |
| --- | --- |
| Refresh a signed-in candidate or recruiter dashboard | The same page returns after a server check. Unsaved edits and file selections clear. |
| Refresh an unlocked administrator dashboard | The account stays signed in. A fresh authenticator code is required to reopen the queues. |
| Refresh during an outage | No private view is mounted. Retry the check or forget the sign-in for this tab. |
| Sign out or successfully change a password | The server revokes all logins for this account. Where available, a browser broadcast clears matching open tabs without waiting for their next request. |
| Use an expired, revoked or no longer permitted login | Sign in again. A login notice also suggests checking cookies if this happens on every reload. |
| Open a fresh, independent tab | The tab has no selector and starts signed out. Browsers may copy tab storage when duplicating a tab or restoring a closed window. Always sign out on a shared computer. |

## What is stored

1. On a secure origin the client creates a random selector for each sign-in. The tab remembers only the selector in session storage. It cannot authenticate a request by itself. Bearer credentials and the administrator unlock credential stay in memory.
2. The API sets a signed, host-only, Secure, HttpOnly cookie for the slot derived from the allowed origin and selector. The public same-origin site uses SameSite Strict. Invited staging uses SameSite None and a partitioned cookie because its API has a different site. Limit credentialed CORS to the browser authentication routes and exact allowed origins.
3. Before rendering routes, the client sends the selector as a header to `POST /api/auth/resume`. The API checks the matching cookie, scope, remaining time, account status, session version, invitation if relevant and current permissions. It reconstructs the original bearer with the same login ID and expiration. No privilege unlock is returned. A successful refresh never adds time to the one-hour lifetime.
4. On a persisted history transition the app discards the frozen private view and credentials. It repeats the server check on return. A temporary failure allows a retry. A confirmed refusal clears the tab selector.

No database migration or additional provider key is required. Deploy the API first or deploy it together with the client. Existing memory-only sessions require one new sign-in to start restoration. Use HTTPS and keep the registered frontend origin exact. Avoid logging cookies, authorization headers or the tab selector. A script running on the same origin could still issue requests, so the existing content security policy and dependency review remain important.

If browser storage is disabled, or all eight cookie slots are occupied, a new sign-in can remain memory-only. Abandoned slots expire with the original login. An API response cannot prove the browser accepted its cookie. Cross-site restrictions can prevent restoration on the invited build even when the public site works. Offline sign-out clears local access immediately but cannot guarantee server revocation. Forgetting the tab during an outage also only clears local access.

## Review checklist

The checks below use fictional accounts. See [the test commands](README.md#verify-hard-refresh-and-logout-in-chromium). Use a disposable local PostgreSQL database ending in `_test`, never a hosted project.

- [x] Reproduce the old sign-in redirect for all three roles. Exercise the compiled public UI, Express and PostgreSQL in [Chromium](session.test.mjs). Assert no redirect through login, no second password request and no automatic administrator unlock.
- [x] Check a fresh independent tab, logout, cookies, browser storage, and server-side session revocation in the same browser suite.
- [x] Exercise signup, session expiry, invitation changes, credentialed CORS, bearer-only clients, simultaneous account slots and password changes in [the API tests](../backend/test/browser-session.test.js).
- [x] Add UI regression coverage for Strict Mode, offline sign-out, history restoration, a delayed result, transient outages and account-scoped sign-out in [the React tests](../frontend/test/restore.ui.test.jsx).
- [x] Cover a [pending recruiter decision](../frontend/test/recruiter.ui.test.jsx) and [a sleeping tab during administrator enrollment](../frontend/test/admin-enrollment.ui.test.jsx). Verification, signup and password recovery now share the same deadline-based countdown.
- [ ] At rollout, verify both deployed revisions, sign in freshly, and repeat refresh and sign-out with each fictional role. Include a real cross-site browser check on invited staging and a mobile browser with its default privacy settings. CI alone cannot establish these results.

## Five open-source checks used in this review

These tools inspect concrete mistakes regardless of who wrote the code. The checks were selected for a React, Express and PostgreSQL project. The optional local analyzers are separate from the runtime dependencies.

| Repository | What was checked | Disposition |
| --- | --- | --- |
| [ESLint](https://github.com/eslint/eslint) with [security rules](https://github.com/eslint-community/eslint-plugin-security) | Frontend lint and backend source checks | Run `npm run lint --prefix frontend` and `npm run check:backend --prefix quality`. Backend complexity is a separate advisory. |
| [Oxlint](https://github.com/oxc-project/oxc) 1.63.0 | Correctness, promises and suspicious patterns | Simplified the asynchronous job search while preserving abort checks and correcting invalid page numbers. The previous variable named next was a URL parameter object. The warning was not evidence of a broken callback. |
| [Knip](https://github.com/webpro-nl/knip) 5.83.1 | Unused files, undeclared imports and exports in all three packages | Removed an unused job badge and a redundant export. Retained CSS font imports and CommonJS handlers used by routes. |
| [jscpd](https://github.com/kucherenko/jscpd) 4.0.5 | Duplicate blocks of at least five lines and 50 tokens | Consolidated the resend timer. Kept a short repeated validation block in separate email and enrollment endpoints. |
| [Playwright](https://github.com/microsoft/playwright) | Real browser navigation, cookie handling, sign-out and layout | Added a local browser regression suite to the PR workflow alongside the existing [axe](https://github.com/dequelabs/axe-core) layout checks. |

The [anti-slop checklist](https://github.com/gretchenfitze/anti-slop) and [React Doctor](https://github.com/millionco/react-doctor) informed the additional React review. Review advisory items individually, especially complex screens and input labeling. Neither tool establishes authorship or certifies production safety.
