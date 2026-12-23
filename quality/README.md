# HireOnyx frontend review

See the [session and hiring workflow review](RELEASE-REVIEW.md) for the latest regression cases, the status update precondition and the scope of the automated review.

Start with the [Summit backend and release checks](SUMMIT.md). See the [component review](component-review.md) for the source of each control, design checks and additional dark-mode test run.

## Automated review for each pull request

The existing frontend lint step runs [Mozilla’s no-unsanitized rules](https://github.com/mozilla/eslint-plugin-no-unsanitized) for browser JavaScript and JSX. The React policy also forbids direct raw HTML and iframe document attributes. The [policy test](../frontend/test/rendering-policy.test.js) parses four examples that should be rejected and one ordinary JSX text example that should pass. It never executes the examples. Check changes to shared render helpers and spread props separately.

After installing the locked packages, run `npm run lint --prefix frontend`, `npm test --prefix frontend` and `npm run check:backend --prefix quality`. The PR workflow runs these and checks known advisories for the three project packages. For a separate [npm registry signature check](https://docs.npmjs.com/cli/commands/npm-audit/), run from the root with registry access.

```sh
npm audit signatures --prefix backend
npm audit signatures --prefix frontend --include=dev
npm audit signatures --prefix quality
```

Record the revision, packages checked and errors. Signatures verify registry provenance for the packages checked. They cannot validate business rules, provider configuration or the security of a package’s behavior. Treat an unavailable registry or an incomplete run as unresolved.

## What to look for

We used the following guides to review the source and Chromium screenshots. Repeat these checks after layout changes. The React Doctor command below runs the automated design review separately.

| Reference | Check in HireOnyx |
| --- | --- |
| [Unslop by Damir Sokolovsky](https://github.com/heydamir/unslop) | Keep the actual job, location and pay prominent. Align search controls to the same baseline, give each city an identifiable photo and caption, and keep the list compact when there are no openings. Do not substitute fictional listings or counts. |
| [Impeccable](https://github.com/pbakaus/impeccable/blob/863e10a921be9122f24ed11539c09cc093e3e1b6/.agents/skills/impeccable/reference/audit.md) | Keep the bright peak clear of the headline and both search labels visible. The homepage should show two full city photos at 360 px, three at 768 px and four at 1,440 px. Check secondary text in dark mode. |
| [Taste Skill](https://github.com/Leonxlnx/taste-skill/blob/bada7b70eb0c0f0d59ebfeac5c3022d54646b0eb/skills/taste-skill/SKILL.md) | Each review queue count links to the corresponding pending records. Missing counts show a dash, distinct from zero. First-time recruiters see how to verify a company before posting. |
| [Anthropic Frontend Design](https://github.com/anthropics/skills/blob/c82f95bc9d46711013adb11f692bcd915f559ce0/skills/frontend-design/SKILL.md) | Summit frames the search with a mountain panorama. On a job page, keep monthly pay and the application button above the description on phones and beside it on desktop. Only a filtered empty search should offer to clear filters. |
| [Vercel Web Interface Guidelines](https://github.com/vercel-labs/web-interface-guidelines/blob/434b7f91364665f2f733b310ec54809bf8f37937/command.md) | Open a Bengaluru job and return to results. Keep the city in the URL. Escape should close the mobile menu or filters and restore focus to the opener. Removing a search term or location should return focus to search. |

## Run the browser checks

Use Node 24 and a local Chrome or Chromium installation. Run from the repository root with staging settings and `VITE_BACKEND_URL` unset. The build below replaces the local `frontend/dist` with a test build. Rebuild for the intended host before deployment.

```sh
npm ci --prefix frontend
npm ci --prefix quality --ignore-scripts
npm test --prefix frontend
FRONTEND_URL=https://careers.hireonyx.example VITE_SUPPORT_EMAIL=support@company.org npm run build:public --prefix frontend
npm test --prefix quality
```

Before the last command, set `CHROME_PATH` for a nonstandard browser path and `QA_SNAPSHOTS` to an absolute directory outside the checkout for optional screenshots.

[Playwright and axe](browser.test.mjs) exercise the compiled app at 360 × 800 and 1,440 × 960 in light mode and 768 × 1,024 in dark mode, with reduced motion enabled. The suite checks discovery, account forms and three role dashboards for horizontal overflow, browser errors and selected WCAG violations. It intercepts requests with fictional data. [Queue tests](../frontend/test/queue-keyboard.ui.test.jsx) also check keyboard focus after pagination and after a status change removes a candidate from a filtered list.

The dashboard checks exercise first visits and populated accounts at each width. They verify that a short search placeholder fits alongside the recruiter status picker. The charts and pending totals use local fixtures only.

### Repeat the layout and keyboard checks

Run each command separately against the same public test build. Use a separate snapshot folder per run if capturing screenshots.

```sh
QA_DARK=1 npm test --prefix quality
QA_EDGE=1 npm test --prefix quality
```

The first command adds dark phone and desktop views. The second covers 320, 390, 992 and 1180 px with long job titles, company names and locations. Check the location pin, pay, action buttons and title descenders for clipping. On phones, open Manage with the keyboard, close it with Escape and check that focus returns to the opener. Open the optional Resume comparison and verify that the PDF guidance stays available.

### Verify hard refresh and logout in Chromium

Run this after building the public fixture above, before replacing it with the invited build. Install the locked backend dependencies. Set `TEST_DATABASE_URL` to a disposable local PostgreSQL database whose name ends in `_test`.

```sh
node --test quality/session.test.mjs
```

[The session test](session.test.mjs) uses a reserved HTTPS origin in Chromium. Playwright forwards each browser request to the real app on loopback and returns its headers and response, without external DNS or mail. Sign-ins use synthetic accounts in a temporary database schema. Check that each dashboard survives reload, an unrelated tab stays signed out, the reviewer must unlock again after refreshing, and signing out or revoking access prevents restoration. This test does not establish third-party cookie support for cross-site deployments.

### Check the invited build

After the public browser checks, build the invited client separately. This replaces `frontend/dist` with a local test bundle. Do not deploy it. Use the same Node, Chrome and package installations as above. Set `CHROME_PATH` if necessary.

```sh
export STAGING_COMMIT="$(git rev-parse HEAD)"
VITE_BACKEND_URL=https://fictional-review.onrender.com npm run build:staging --prefix frontend
node --test quality/staging.test.mjs
unset STAGING_COMMIT
```

The [invited tests](staging.test.mjs) check the build label, indexing restrictions and API policy. Chromium loads the generated files with the staging response headers, blocks service workers and intercepts requests locally. The API name above is a fixture. No hosted service, credentials or email are required.

The 360 px dark and 1,440 px light runs cover invited setup and recovery screens, all three sign-ins, admin unlock and lock, keyboard-accessible control names, page width and selected axe rules. A second pass simulates an HTTP 502 followed by an HTTP 503 at startup. It checks that the connection notice appears and clears, readiness recovers before the first sign-in and each role sends exactly one sign-in request. The separate database journey and a hosted rehearsal are still needed to verify real API behavior and deployment settings.

## Review the source

Run [React Doctor](https://github.com/millionco/react-doctor/blob/6477745de287cea9bae6aecf6d8847d280ba5ee3/skills/react-doctor/SKILL.md) separately from the browser tests. Its design command checks React source for issues in layout, typography, interaction, motion and accessibility.

```sh
cd frontend
npx --yes react-doctor@0.9.23 design . --no-score --no-telemetry --no-supply-chain --no-cache --json --yes
```

Review findings on the rendered page. Test screen readers, zoom, touch devices and other browser engines separately.
