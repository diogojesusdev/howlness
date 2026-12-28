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
 * The steps are independent, so a plan runs them all at once, but they share the CPU: `testWorkers` sets the workers of
 * each vitest run so that three suites together do not start 15 workers on 6 cores.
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
  // Types and constants the engine and the page share. The landing scripts import nothing from it.
  if (file.startsWith('packages/protocol/')) return 'protocol';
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
 * an unlisted file (or any change outside apps/engine/src) runs all of them; a listed one runs the engine*.integration
 * files (the general smoke test) plus its own files. Keep the entries narrow: a feature folder or one module with its own
 * integration file. CI runs the full suite on every push to main, so a wrong entry costs a red CI, not a bad release.
 */
const SMOKE = ['engine.integration.test.ts', 'engine-turns.integration.test.ts', 'engine-sessions.integration.test.ts', 'engine-copilot.integration.test.ts'];
const INTEGRATION_AREAS = [
  [/^apps\/engine\/src\/features\/openspec\//, ['openspec.integration.test.ts', 'openspec-env.integration.test.ts', 'openspec-extras.integration.test.ts', 'openspec-workspace-master.integration.test.ts', 'openspec-parity.integration.test.ts', 'openspec-related.integration.test.ts', 'openspec-repos.integration.test.ts']],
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
  const files = new Set(SMOKE);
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
 * Shared, protocol and tooling changes run both unit suites; only shared and tooling ones can break the landing scripts.
 */
export function checksFor(changed) {
  const scopes = new Set(changed.map(scopeOf));
  scopes.delete('ignore');
  if (scopes.size === 0) return { label: 'no checks (docs only)', steps: [] };

  const everything = scopes.has('shared');
  const shared = everything || scopes.has('protocol');
  const names = new Set();
  if (shared || scopes.has('engine')) names.add('engine-typecheck');
  if (shared || scopes.has('desktop')) {
    names.add('svelte-check');
    names.add('desktop-tsc');
  }
  if (shared || scopes.has('engine') || scopes.has('engine-integration')) names.add('integration');
  if (everything || scopes.has('tooling') || scopes.has('landing-integration')) names.add('integration-landing');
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

const VITEST_STEPS = new Set(['unit-engine', 'unit-ui', 'integration', 'integration-landing']);
const CHECKER_STEPS = new Set(['engine-typecheck', 'svelte-check', 'desktop-tsc']);

/**
 * Vitest workers for each suite of one landing, by step name; a suite that is not in the result keeps vitest's default.
 *
 * The integration suite mostly waits (for an engine to boot, a turn to end): four engines at once use about two cores.
 * It therefore always gets four workers, also on a busy machine, where one worker took twice as long and saved little.
 * The other suites are CPU-bound. They share the cores left free (`busyCores` is what other processes use right now)
 * after one for the type checkers and one for integration. The floor matters because that load is one sample taken at
 * the start and the count holds for the whole run: unit-engine, the longest of them, never drops below two workers.
 */
export function testWorkers(plan, cores, busyCores = 0) {
  const names = plan.steps.map((step) => step.name);
  const integration = names.includes('integration');
  const cpuBound = names.filter((name) => VITEST_STEPS.has(name) && name !== 'integration');
  const free = Math.max(0, cores - busyCores);
  const quiet = free >= cores / 2;
  const workers = {};
  if (integration) workers.integration = cores >= 4 ? 4 : 2;
  if (cpuBound.length === 0 || (cpuBound.length === 1 && !integration && quiet)) return workers;
  const reserved = (names.some((name) => CHECKER_STEPS.has(name)) ? 1 : 0) + (integration ? 1 : 0);
  const share = Math.floor((free - reserved) / cpuBound.length);
  for (const name of cpuBound) workers[name] = Math.max(name === 'unit-engine' || quiet ? 2 : 1, share);
  return workers;
}

/** Failures that come from a loaded machine or a Windows file race, for a step that does not name a failed test file. */
const FLAKE = /EPERM|EBUSY|ECONNRESET|engine did not become ready|Test timed out|Hook timed out|timed out in \d+ms/;
/** More failed files than this is a broken change, not a flake. */
const MAX_RETRY_FILES = 3;

/** The test file a vitest output line reports as failed, or null. */
export function failedTestFile(line) {
  return /^\s*FAIL\s+(\S+\.test\.ts)(?:\s|$)/.exec(line)?.[1] ?? null;
}

/**
 * The step to run once more after a failure, or null when the failure is final. A vitest suite repeats only the files
 * that failed. The caller runs it alone, after the other steps: a test that fails there too fails the landing.
 */
export function retryOf(step, { failedFiles = [], output = '', timedOut = false }) {
  if (timedOut || failedFiles.length > MAX_RETRY_FILES) return null;
  // An error outside any test names no file, so the failed files alone would not repeat it.
  const unhandled = /Unhandled (Error|Rejection)/.test(output);
  if (VITEST_STEPS.has(step.name) && failedFiles.length > 0 && !unhandled) return { ...step, args: [...step.args.slice(0, 2), ...failedFiles] };
  return FLAKE.test(output) ? step : null;
}

/**
 * Hooks Git only runs when pushing or receiving. A landing commits, rebases, merges and checks out, never pushes, so
 * these (howlness's own pre-push guard among them) cannot change what a batched landing does. Any other hook can.
 */
const PUSH_ONLY_HOOKS = new Set(['pre-push', 'pre-receive', 'update', 'proc-receive', 'post-receive', 'post-update', 'push-to-checkout', 'sendemail-validate']);

/** The hooks in a hooks folder that could run during a landing (samples and push-only hooks do not). */
export function landingHooks(names) {
  return names.filter((name) => !name.endsWith('.sample') && !PUSH_ONLY_HOOKS.has(name));
}
