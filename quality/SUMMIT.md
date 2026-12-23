# Summit release review

Local review based on PR 3 at `419d39ddbeddb69db62f505c08f0366150d59a24`. The source snapshot includes the changes. No deployment is implied.

## What to try

The [production client](../frontend/src) uses Summit for search, navigation, listing details and the workspaces. The recruiter overview uses the [Sidekick board layout](../frontend/src/pages/recruiter/HiringBoard.jsx). Each group has an icon, text and count. Grouping happens before trimming the overview, so a run of recent jobs cannot hide pending or paused jobs. Manage opens the relevant actions. Rejected and revoked listings have separate groups when present. The expanded list is still available. Board filters only change the view. The server controls permissions, publication and access to applicants.

The [offline preview](../frontend/editions/README.md) uses fictional data and in-memory role switching. That switch and those listings are absent from the public build. A user who wants to change roles in the application must sign in with the appropriate account.

## Server contracts

- Public search keeps its original phrase default. For a multi-word query, the new client asks for `match=all`. The API checks every term against title, company, city, work type and skills. SQL binds the values. Unknown or repeated filters are rejected.
- `GET /api/jobs/shortlist` is for the current candidate. It returns filtered counts and a page of currently open jobs. Use `view=saved` for the saved subset. The public endpoint omits bookmark fields. A saved link cannot expose a withdrawn or unapproved listing.
- `GET`, `POST` and `DELETE` on `/api/jobs/:id/saved` read, save and remove. Send no body. The session supplies the candidate identity. A unique pair prevents duplicate saves. A closed job can still be removed. Saved responses are private and uncached. No Resume contents are stored in this table.
- The API verifies the saved-job schema and restricted role grants. The single-service launcher validates the public origin, HTML entry point, local build references and initial reviewer pairing settings before serving traffic. These checks cover packaging errors. They cannot verify provider uptime.

## Why these open-source projects

| Source | Use in this review |
| --- | --- |
| [Node.js](https://github.com/nodejs/node) | Built-in HTTP, test runner and V8 coverage exercised the actual Express handlers, parser workers and access checks. Coverage includes the loaded files matching the package script. A file never loaded can be absent from this percentage. |
| [node-postgres](https://github.com/brianc/node-postgres) | The production driver ran the application queries with real PostgreSQL sessions and restricted roles. |
| [PostgreSQL](https://github.com/postgres/postgres) | Ran migration replay, grants, [plan inspection](https://www.postgresql.org/docs/17/using-explain.html), [integrity checks](https://www.postgresql.org/docs/17/app-pgamcheck.html), archive restore and an independent cold-copy recovery. See [database details](db-quality.md). |
| [ESLint](https://github.com/eslint/eslint) and [eslint-plugin-security](https://github.com/eslint-community/eslint-plugin-security) | [Required checks](backend.mjs) for backend control flow, imports, unsafe evaluation and related patterns. Cyclomatic complexity is a separate advisory. A high score marks code that merits review. |
| [Oxc](https://github.com/oxc-project/oxc) | Used Oxlint as a second pass over source and test code, including the isolated previews. Reviewed the findings on request bodies, control characters and response shaping. |
| [lockfile-lint](https://github.com/lirantal/lockfile-lint) | Checked package names, npm registry host, integrity fields and HTTPS in each of the four lockfiles. The check does not query current vulnerability advisories. |
| [Vitest](https://github.com/vitest-dev/vitest) and [React Testing Library](https://github.com/testing-library/react-testing-library) | Verified controls by role and accessible name. The separate [journey](../frontend/test/journey.test.jsx) uses the actual React client, Express and PostgreSQL with test mail capture. |
| [Vite](https://github.com/vitejs/vite), [Playwright](https://github.com/microsoft/playwright) and [axe-core](https://github.com/dequelabs/axe-core) | Built the public client and exercised the result in Chromium. [Browser checks](browser.test.mjs) use intercepted synthetic responses. They cover saved roles, board counts, overflow, selected accessibility rules and runtime errors. |

These checks use real PostgreSQL because triggers, privileges, transaction boundaries and restore behavior matter here. [pg-mem](https://github.com/oguimbal/pg-mem) was considered for fast unit tests and [pgTAP](https://github.com/theory/pgtap) for SQL assertions. Neither was needed for this pass. The native Node runner was already in use and supplied coverage without a second instrumentation layer. The [original control review](../BACKEND-CONTROLS.md) describes prior checks, including historical dependency results. Rerun the advisory checks on this snapshot before release.

## Repeat locally

Use Node 24, PostgreSQL 17 with client binaries and contrib, and Chrome or Chromium. Install the checked-in dependencies. Set `CHROME_PATH` to the local browser and `TEST_DATABASE_URL` to a fresh, disposable **local** database ending in `_test`. Never point tests at a provider database. Run the PostgreSQL tools as a non-root user.

```sh
set -eu
npm ci --prefix backend
npm ci --prefix frontend
npm ci --prefix quality --ignore-scripts
npm run check:backend --prefix quality
npm run lint --prefix frontend
: "${TEST_DATABASE_URL:?set the local test database first}"
npm run test:coverage --prefix backend
npm run test:journey --prefix backend
npm test --prefix frontend
export PATH="$(pg_config --bindir):$PATH"
RESTORE_FORMAT=custom node --test --test-concurrency=1 backend/test/db-quality.js backend/test/hosting-grants.js backend/test/restore.js backend/test/load.js backend/test/registration.js
RESTORE_FORMAT=cold node --test backend/test/restore.js
FRONTEND_URL=https://careers.hireonyx.example VITE_SUPPORT_EMAIL=support@company.org npm run build:public --prefix frontend
node -e "require('./backend/serve-public').publicFrontend({NODE_ENV:'production', FRONTEND_URL:'https://careers.hireonyx.example'})"
node --test quality/session.test.mjs
npm test --prefix quality
QA_DARK=1 npm test --prefix quality
```

Additional checks use separate CLI tools. Run them from the repository root on a machine with access to the npm registry. They are development tools and do not ship with the server.

```sh
set -eu
npx --yes oxlint@1.81.0 backend frontend/src frontend/editions quality frontend/test frontend/scripts frontend/*.js
for unit in backend frontend frontend/editions quality
do
  npx --yes lockfile-lint@5.1.1 --path "$unit/package-lock.json" --validate-https --allowed-hosts npm --validate-integrity-strict --validate-package-names
  npm audit --prefix "$unit" --audit-level=high
done
```

## Release order

1. Review this snapshot and rerun dependency advisories with registry access. Confirm any shared passwords or exposed keys were replaced. Never paste credentials into the review.
2. Follow [the launch guide](../LAUNCH.md) and [restore guide](../RESTORE.md). Verify a recoverable backup of the intended database and private objects in an isolated environment first. Apply `backend/src/db/schema.sql` then `backend/src/db/runtime-grants.sql` as the owner. Confirm readiness using the restricted login.
3. After approval, release the matching backend and frontend to staging. Confirm account registration, independent email delivery, admin MFA, review, save, PDF submission, status changes and removal. Check alert delivery and startup after idle. Keep production approval separate.
4. Record observed deployment versions and rollback instructions. Only release after these checks. Existing personal bookmarks can remain in the additive table during an application rollback. Avoid deleting tables to revert a deployment.
