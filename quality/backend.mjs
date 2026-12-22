// Run from the repo root with npm run check:backend --prefix quality.
// Static analysis only. No app imports, .env files, database or provider calls.
import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ESLint } from 'eslint';
import security from 'eslint-plugin-security';

const cwd = fileURLToPath(new URL('../backend/', import.meta.url));
const sources = ['server.js', 'serve-public.js', 'src/**/*.js', 'scripts/**/*.js'];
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
const required = [...core, ...controls.map(rule => 'security/' + rule)];

async function check() {
  const lint = new ESLint({
    cwd,
    allowInlineConfig: false,
    overrideConfigFile: true,
    overrideConfig: [{
      languageOptions: { sourceType: 'commonjs' },
      plugins: { security },
      rules: {
        ...Object.fromEntries(required.map(id => [id, 'error'])),
        // A zero threshold collects all functions for ranking. The ranking
        // is advisory and never suppresses a source or parser error.
        complexity: ['warn', { max: 0, variant: 'classic' }],
      },
    }],
  });
  const results = await lint.lintFiles(sources);
  const functions = [];
  let issues = 0;
  for (const result of results) {
    const path = relative(cwd, result.filePath).replaceAll('\\', '/');
    for (const item of result.messages) {
      const location = `backend/${path}:${item.line}:${item.column}`;
      if (item.ruleId === 'complexity' && item.severity === 1) {
        // The pinned ESLint version exposes the count in its message only.
        const match = /^(.+) has a complexity of (\d+)\./.exec(item.message);
        if (!match) throw new Error('Unexpected ESLint complexity result.');
        functions.push({ location, name: match[1], score: Number(match[2]) });
      } else {
        issues++;
        console.error(location, item.ruleId ?? 'parse or configuration error');
      }
    }
  }
  console.log(`${results.length} files, ${core.length} ESLint rules, ${controls.length} security rules, ${issues} issues`);
  if (issues) process.exitCode = 1;
  if (!functions.length) throw new Error('No backend functions found.');
  functions.sort((a, b) => b.score - a.score || a.location.localeCompare(b.location, 'en'));
  console.log(`Highest cyclomatic complexity among ${functions.length} functions (advisory)`);
  for (const { score, name, location } of functions.slice(0, 5)) {
    console.log(String(score).padStart(4), location, name);
  }
}

check().catch(error => {
  console.error('Backend analysis could not complete.', error.message);
  process.exitCode = 2;
});
