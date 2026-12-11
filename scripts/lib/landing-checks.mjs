/**
 * Which checks `land` runs for a set of changed files.
 *
 * The landing gate is the fast gate: it must catch a broken build or a broken unit test before main moves.
 * Everything slower (the whole integration suite on every change, e2e) is CI's job on `main`
 * (.github/workflows/release.yml runs `npm run verify` on every push and publishes only when it is green).
 *
 * Measured on an idle machine (seconds), each step on its own:
 *   engine-typecheck 25-65 · svelte-check 25-90 · desktop-tsc 15 · integration 175 serial, ~70 in parallel
 * The steps are independent, so a plan runs them all at once and takes about as long as its slowest one.
 */

const STEPS = {
  'engine-typecheck': { name: 'engine-typecheck', command: 'npm', args: ['run', 'typecheck'] },
  'svelte-check': { name: 'svelte-check', command: 'npm', args: ['exec', '-w', '@howlness/desktop', '--', 'svelte-check', '--tsconfig', './tsconfig.json'] },
  'desktop-tsc': { name: 'desktop-tsc', command: 'npm', args: ['exec', '-w', '@howlness/desktop', '--', 'tsc', '-p', 'electron/tsconfig.json'] },
  'unit-engine': { name: 'unit-engine', command: 'node', args: ['scripts/chat-suite.mjs', 'unit-engine'] },
  'unit-ui': { name: 'unit-ui', command: 'node', args: ['scripts/chat-suite.mjs', 'unit-ui'] },
  integration: { name: 'integration', command: 'node', args: ['scripts/chat-suite.mjs', 'integration-engine'] },
  'integration-landing': { name: 'integration-landing', command: 'node', args: ['scripts/chat-suite.mjs', 'integration-landing'] },
  'script-syntax': { name: 'script-syntax', command: 'node', args: ['--check', 'scripts/worktree.mjs'] },
};

/** What a changed file affects. `ignore` needs no check at all. */
export function scopeOf(file) {
  if (file.startsWith('docs/') || file.startsWith('agents-todo/') || file.startsWith('.github/') || file.startsWith('e2e/')) return 'ignore';
  if (/\.md$/i.test(file) || file === '.gitignore') return 'ignore';
  if (file === 'scripts/worktree.mjs' || file === 'scripts/lib/landing-checks.mjs') return 'tooling';
  if (file === 'apps/engine/test/landing-batch.integration.test.ts') return 'landing-integration';
  if (file.startsWith('apps/desktop/')) return 'desktop';
  if (file.startsWith('apps/engine/test/')) {
    // An integration test or its helpers only run in the integration suite.
    return /\.integration\.test\.ts$|\/helpers\//.test(file) ? 'engine-integration' : 'engine-unit-test';
  }
  if (file.startsWith('apps/engine/')) return 'engine';
  return 'shared';
}

/**
 * The steps a change needs, to run in parallel. Anything unknown counts as shared and gets everything.
 * Desktop and engine do not import each other (both depend on packages/protocol), so a change to one skips the other's checks.
 * Shared and tooling changes run both unit suites.
 */
export function checksFor(changed) {
  const scopes = new Set(changed.map(scopeOf));
  scopes.delete('ignore');
  if (scopes.size === 0) return { label: 'no checks (docs only)', steps: [] };

  const shared = scopes.has('shared');
  const names = new Set();
  if (shared || scopes.has('engine')) names.add('engine-typecheck');
  if (shared || scopes.has('desktop')) {
    names.add('svelte-check');
    names.add('desktop-tsc');
  }
  if (shared || scopes.has('engine') || scopes.has('engine-integration')) names.add('integration');
  if (shared || scopes.has('tooling') || scopes.has('landing-integration')) names.add('integration-landing');
  if (scopes.has('tooling')) names.add('script-syntax');
  if (shared || scopes.has('engine') || scopes.has('engine-integration') || scopes.has('engine-unit-test') || scopes.has('tooling')) names.add('unit-engine');
  if (shared || scopes.has('desktop') || scopes.has('tooling')) names.add('unit-ui');

  const steps = Object.keys(STEPS).filter((name) => names.has(name)).map((name) => STEPS[name]);
  return { label: steps.map((step) => step.name).join(' + '), steps };
}
