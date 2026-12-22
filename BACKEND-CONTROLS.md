# HireOnyx backend control review

22 December 2026 · Local code and synthetic requests on loopback · Node 24

For the later Summit revisions and the current scope of verification, see [the Summit review](quality/SUMMIT.md). Dependency advisory results below apply to the earlier snapshot only.

## What changed

The React client sends JSON for edits, multipart forms for PDF submissions and no body for actions such as requesting a verification email. The JSON parser skips other formats. An optional-body handler could therefore treat an unsupported payload as an empty request.

[API middleware](backend/src/middleware/apiContract.js) now checks the method, body format and encoding before the application handles a write. It accepts multipart only on the two existing PDF POST routes. Authentication, account quotas and PDF validation still run on those routes. The [server](backend/server.js) shares the method list with CORS and handles preflight separately. Static assets and the readiness probe retain their existing handlers.

These checks preserve a bodyless request, reject unsupported formats with HTTP 415, reject bodies on read and withdrawal operations with HTTP 400, and keep unknown methods on the existing HTTP 404 response. Each route still validates its own permitted fields and user permissions. The frontend needs no new credential or storage setting.

## Five backend control references

The projects below cover the HTTP controls used by this Express application. The selection reflects their relevance and adoption. Approximate GitHub star counts indicate popularity only.

| Project | How it was used | Local evidence |
| --- | --- | --- |
| [OWASP ASVS 5.0.0](https://github.com/OWASP/ASVS/blob/v5.0.0/5.0/en/0x13-V4-API-and-Web-Service.md) · 3.9k | Applied 4.1.1 and 4.1.4 to response types, character encoding and permitted HTTP methods. | [Method policy](backend/src/middleware/apiContract.js) and [response tests](backend/test/api-contract.test.js) |
| [OWASP Cheat Sheet Series](https://github.com/OWASP/CheatSheetSeries/blob/master/cheatsheets/REST_Security_Cheat_Sheet.md#validate-content-types) · 34.6k | Used the REST request format guidance and [file upload controls](https://github.com/OWASP/CheatSheetSeries/blob/master/cheatsheets/File_Upload_Cheat_Sheet.md) to separate JSON from upload routes while preserving the existing one-file and size limits. | [Upload handler](backend/src/middleware/pdfUpload.js), [application route](backend/src/routes/applications.routes.js) and [skills route](backend/src/routes/matching.routes.js) |
| [Helmet](https://github.com/helmetjs/helmet) · 10.8k | Exercised the installed 8.1.0 middleware. Checked that API successes and errors prevent MIME sniffing, suppress referrers and omit the framework header. Also checked the app's no-store and ETag policy. | [Server](backend/server.js) and [HTTP tests](backend/test/api-contract.test.js) |
| [express-rate-limit](https://github.com/express-rate-limit/express-rate-limit/blob/main/readme.md) · 3.3k | Exercised the installed 8.7.6 limiter with two synthetic account IDs. Checked the 20-request application quota, HTTP 429, retry delay, draft-8 headers, account separation and absence of plain account IDs. | [Account quotas](backend/src/middleware/limits.js) and [limiter harness](backend/test/api-contract.test.js) |
| [ESLint Security](https://github.com/eslint-community/eslint-plugin-security) · 2.4k | Applied nine source rules locally to 64 backend files. Replaced the flagged dynamic parser import. All nine checks passed on the second run. | [PDF parent](backend/src/services/pdfProcess.js), [child](backend/src/services/pdfWorker.js) and [permission checks](backend/test/pdf-permissions.test.js) |

## Five open-source tools used for detection

| Tool | What ran locally |
| --- | --- |
| [ESLint Security](https://github.com/eslint-community/eslint-plugin-security) | Nine plugin rules for unsafe loading, evaluation and related checks. The fixed parser import is described below. |
| [ESLint](https://github.com/eslint/eslint) | Twelve core rules covering control flow, promises, evaluation and object handling. An implicit return from Multer's Promise executor was removed. The callback remains responsible for completion. |
| [npm CLI](https://github.com/npm/cli) | The advisory check returned zero known issues for each of the three lockfiles at review time. The backend signature check verified registry signatures for 143 packages. |
| [Sigstore JS](https://github.com/sigstore/sigstore-js) | npm's attestation verifier validated attestations for 21 backend packages. Other packages do not gain provenance coverage from that result. |
| [lockfile-lint](https://github.com/lirantal/lockfile-lint) | Verified npm registry host, HTTPS, package name and strict integrity fields across backend, frontend and browser tests. This checks metadata and complements npm's installation integrity checks. |

Run from the repository root after installing dependencies. These commands use the npm registry. The temporary tools stay outside the application.

```sh
tools="$(mktemp -d)"
npm install --prefix "$tools" --ignore-scripts --no-audit --no-fund --save-exact lockfile-lint@5.1.1
for unit in backend frontend quality
do
  npm audit --prefix "$unit"
  "$tools/node_modules/.bin/lockfile-lint" --path "$unit/package-lock.json" --validate-https --allowed-hosts npm --validate-integrity-strict --validate-package-names
done
(cd backend && npm audit signatures --ignore-scripts)
```

## Reproduce the checks

The following run passed all 13 tests with zero skips, including four new API contract tests. It used no database connections, production credentials or live mail. Run from the repository root after installing backend dependencies.

```sh
cd backend
node --test --test-concurrency=1 test/api-contract.test.js test/startup.test.js test/staging-origin.test.js test/serve-public.test.js
```

For the lint pass, use the repo's installed frontend ESLint 10.17.0 and a temporary installation of the plugin outside the project. Run the following from the repository root. No plugin code is loaded by the server.

```sh
cd backend
export POLICY_DIR="$(mktemp -d)"
npm install --prefix "$POLICY_DIR" --ignore-scripts --no-fund --no-audit --save-exact eslint-plugin-security@4.2.1
node - <<'NODE'
const { ESLint } = require('../frontend/node_modules/eslint');
const security = require(process.env.POLICY_DIR + '/node_modules/eslint-plugin-security');
const core = [
  'no-eval', 'no-implied-eval', 'no-new-func', 'no-proto', 'no-extend-native',
  'no-async-promise-executor', 'no-unsafe-finally', 'no-promise-executor-return',
  'no-dupe-keys', 'no-fallthrough', 'no-unreachable', 'no-unsafe-optional-chaining',
];
const controls = [
  'detect-buffer-noassert', 'detect-disable-mustache-escape', 'detect-eval-with-expression',
  'detect-new-buffer', 'detect-no-csrf-before-method-override', 'detect-non-literal-require',
  'detect-pseudoRandomBytes', 'detect-bidi-characters', 'detect-invisible-characters',
];
async function check() {
  const eslint = new ESLint({
    overrideConfigFile: true,
    overrideConfig: [{
      languageOptions: { sourceType: 'commonjs' },
      plugins: { security },
      rules: Object.fromEntries([...core, ...controls.map(name => 'security/' + name)]
        .map(name => [name, 'error'])),
    }],
  });
  const results = await eslint.lintFiles(['server.js', 'serve-public.js', 'src/**/*.js', 'scripts/**/*.js']);
  const flags = results.flatMap(file => file.messages.map(m =>
    [file.filePath.slice(process.cwd().length + 1), m.ruleId, m.line]));
  console.log(results.length, 'files reviewed', flags);
  if (flags.length) process.exitCode = 1;
}
check().catch(() => { process.exitCode = 2; });
NODE
```

**Parser loading.** The [nonliteral require rule](https://github.com/eslint-community/eslint-plugin-security/blob/main/docs/rules/detect-non-literal-require.md) flagged a module path supplied by the parent. Although uploads had no control over it, the skills worker now imports the fixed package name `pdf-parse`. Node's resolver also requires the installed package's own manifest. The [process test](backend/test/pdf-process.test.js) checks that the bootstrap list includes that specific file and excludes the package directory. On runtimes supporting permission removal, the worker drops bootstrap reads and addon access before processing the document. Run `node --test --test-concurrency=1 test/pdf-process.test.js test/pdf-permissions.test.js` in the backend directory to verify both worker modes.

## Limits

This is a targeted first-party control review. It does not certify ASVS compliance or a production environment. The in-process rate limiter resets on restart and has separate counters per instance. Recheck proxy trust and shared quota enforcement before scaling. Verify host-level PDF isolation, independent recovery and alert delivery separately under the [release checklist](LAUNCH.md). An independent assessment is still needed.
