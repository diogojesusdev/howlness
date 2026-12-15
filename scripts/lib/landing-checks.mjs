/**
 * Which checks `land` runs for a set of changed files.
 *
 * The landing gate is the fast gate: it must catch a broken build or a broken unit test before main moves.
 * Everything slower (the whole integration suite on every change, e2e) is CI's job on `main`
 * (.github/workflows/release.yml runs `npm run verify` on every push and publishes only when it is green).
 *
 * Measured over the landing queue (median / p90 seconds, with other sessions running):
 *   svelte-check 76/150 · engine-typecheck 49/70 · desktop-tsc 22/37 · unit-engine 81/104 · unit-ui 24/39
 *   integration (all 14 files) 281/432 · integration-landing 172/276 (before it was split in three files)
 * The steps are independent, so a plan runs them all at once, but they share the CPU: `testWorkers` caps each
 * vitest run so that three suites together do not start 15 workers on 6 cores.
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
  'unit-scripts': { name: 'unit-scripts', command: 'node', args: ['scripts/chat-suite.mjs', 'unit-scripts'] },
  'package-syntax': { name: 'package-syntax', command: 'node', args: ['--check', 'scripts/package-npm.mjs'] },
  // Runs the launcher against a fake registry: about two and a half minutes, so only a launcher change pays for it.
  'unit-launcher': { name: 'unit-launcher', command: 'node', args: ['scripts/chat-suite.mjs', 'unit-launcher'] },
};

/** What a changed file affects. `ignore` needs no check at all. */
export function scopeOf(file) {
  if (file.startsWith('docs/') || file.startsWith('.github/') || file.startsWith('e2e/')) return 'ignore';
  if (/\.md$/i.test(file) || file === '.gitignore') return 'ignore';
  if (file.startsWith('packages/launcher/')) return 'launcher';
  if (file === 'scripts/package-npm.mjs' || /^scripts\/lib\/npm-[\w-]+\.(test\.)?mjs$/.test(file)) return 'packaging';
  if (file === 'scripts/worktree.mjs' || /^scripts\/lib\/landing-[\w-]+\.(test\.)?mjs$/.test(file)) return 'tooling';
  if (/^apps\/engine\/test\/landing-batch[\w-]*\.integration\.test\.ts$|^apps\/engine\/test\/helpers\/landing-fixture\.ts$/.test(file)) return 'landing-integration';
  if (file.startsWith('apps/desktop/')) return 'desktop';
  if (file.startsWith('apps/engine/test/')) {
    // An integration test or its helpers only run in the integration suite.
    return /\.integration\.test\.ts$|\/helpers\//.test(file) ? 'engine-integration' : 'engine-unit-test';
  }
  if (file.startsWith('apps/engine/')) return 'engine';
  return 'shared';
}

/**
 * Engine source that only the named integration files exercise. The integration suite boots the whole engine, so
 * an unlisted file (or any change outside apps/engine/src) runs all of them; a listed one runs `engine.integration`
 * (the general smoke test) plus its own files. Keep the entries narrow: a feature folder or one module with its own
 * integration file. CI runs the full suite on every push to main, so a wrong entry costs a red CI, not a bad release.
 */
const SMOKE = 'engine.integration.test.ts';
const INTEGRATION_AREAS = [
  [/^apps\/engine\/src\/features\/openspec\//, ['openspec.integration.test.ts', 'openspec-env.integration.test.ts', 'openspec-extras.integration.test.ts', 'openspec-orchestrator.integration.test.ts', 'openspec-parity.integration.test.ts', 'openspec-repos.integration.test.ts']],
  [/^apps\/engine\/src\/features\/hooks\//, ['hooks.integration.test.ts']],
  [/^apps\/engine\/src\/(source-control|git)\.ts$/, ['source-control.integration.test.ts']],
  [/^apps\/engine\/src\/reviews\.ts$/, ['reviews.integration.test.ts']],
  [/^apps\/engine\/src\/user-memory\.ts$/, ['user-memory.integration.test.ts']],
  [/^apps\/engine\/src\/resilience\.ts$/, ['resilience.integration.test.ts']],
  [/^apps\/engine\/src\/mcp[\w-]*\.ts$/, ['mcp-on-request.integration.test.ts']],
  [/^apps\/engine\/src\/copilot\//, ['copilot-only.integration.test.ts']],
];

/**
 * The integration files a change needs, or null for all of them. Only engine source changes can be narrowed, and
 * only when every changed engine file belongs to a known area and nothing else (desktop, protocol, scripts) is shared.
 */
export function integrationFilesFor(changed) {
  const relevant = changed.filter((file) => scopeOf(file) !== 'ignore');
  const engineSource = relevant.filter((file) => scopeOf(file) === 'engine');
  if (engineSource.length === 0 || relevant.some((file) => !['engine', 'desktop'].includes(scopeOf(file)))) return null;
  const files = new Set([SMOKE]);
  for (const file of engineSource) {
    const area = INTEGRATION_AREAS.find(([pattern]) => pattern.test(file));
    if (!area) return null;
    area[1].forEach((name) => files.add(name));
  }
  return [...files].sort();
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
  if (scopes.has('packaging')) {
    names.add('unit-scripts');
    names.add('package-syntax');
  }
  if (scopes.has('launcher')) names.add('unit-launcher');
  if (shared || scopes.has('engine') || scopes.has('engine-integration') || scopes.has('engine-unit-test') || scopes.has('tooling')) names.add('unit-engine');
  if (shared || scopes.has('desktop') || scopes.has('tooling')) names.add('unit-ui');

  const only = names.has('integration') ? integrationFilesFor(changed) : null;
  const steps = Object.keys(STEPS).filter((name) => names.has(name)).map((name) => (
    name === 'integration' && only ? { ...STEPS[name], args: [...STEPS[name].args, ...only.map((file) => `test/${file}`)] } : STEPS[name]
  ));
  return { label: steps.map((step) => step.name).join(' + '), steps };
}

/**
 * Vitest workers per suite when a plan runs several suites at once. Each suite alone would start one worker per core
 * (unit) or four (integration); together that is far more than the machine has, and the extra processes only slow each
 * other down until tests time out and are retried. Half the cores each, never fewer than two.
 */
export function testWorkers(plan, cores) {
  const suites = plan.steps.filter((step) => /^(unit-engine|unit-ui|integration)$/.test(step.name)).length;
  return suites > 1 ? Math.max(2, Math.floor(cores / 2)) : null;
}
