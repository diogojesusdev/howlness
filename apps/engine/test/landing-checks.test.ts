import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script module, no declarations
import { checksFor, failedTestFile, integrationFilesFor, landingHooks, retryOf, scopeOf, testWorkers } from '../../../scripts/lib/landing-checks.mjs';

const names = (files: string[]): string[] => checksFor(files).steps.map((step: { name: string }) => step.name);

const SMOKE = ['engine-copilot.integration.test.ts', 'engine-sessions.integration.test.ts', 'engine-turns.integration.test.ts', 'engine.integration.test.ts'];

describe('landing checks', () => {
  it('runs nothing for docs, e2e specs and workflow files', () => {
    expect(names(['README.md', 'docs/PLAN.md', 'e2e/chat.spec.ts', '.github/workflows/release.yml'])).toEqual([]);
  });

  it('checks a desktop change without touching the engine', () => {
    expect(names(['apps/desktop/src/App.svelte'])).toEqual(['svelte-check', 'desktop-tsc', 'unit-ui']);
  });

  it('checks an engine source change with the integration suite', () => {
    expect(names(['apps/engine/src/main.ts'])).toEqual(['engine-typecheck', 'unit-engine', 'integration']);
  });

  it('keeps a unit-test-only change to the unit tests, but an integration test gets the suite', () => {
    expect(names(['apps/engine/test/store.test.ts'])).toEqual(['unit-engine']);
    expect(names(['apps/engine/test/engine.integration.test.ts'])).toEqual(['unit-engine', 'integration']);
    expect(names(['apps/engine/test/helpers/engine.ts'])).toEqual(['unit-engine', 'integration']);
  });

  it('gives shared and unknown files every check', () => {
    expect(scopeOf('scripts/chat-suite.mjs')).toBe('shared');
    expect(names(['package.json'])).toEqual(['engine-typecheck', 'svelte-check', 'desktop-tsc', 'unit-engine', 'unit-ui', 'integration', 'integration-landing']);
  });

  it('gives a protocol change every check except the tests of the landing scripts', () => {
    expect(names(['packages/protocol/src/index.ts'])).toEqual(['engine-typecheck', 'svelte-check', 'desktop-tsc', 'unit-engine', 'unit-ui', 'integration']);
    expect(names(['packages/protocol/src/index.ts', 'scripts/worktree.mjs'])).toContain('integration-landing');
    expect(names(['packages/protocol/src/index.ts', 'package.json'])).toContain('integration-landing');
  });

  it('adds the checks of every area a change spans, once', () => {
    expect(names(['apps/desktop/src/a.ts', 'apps/engine/src/b.ts', 'README.md'])).toEqual([
      'engine-typecheck', 'svelte-check', 'desktop-tsc', 'unit-engine', 'unit-ui', 'integration',
    ]);
  });

  it('runs the launcher tests only for a launcher change, and the payload tests for the packaging script', () => {
    expect(names(['packages/launcher/lib/start.mjs'])).toEqual(['unit-launcher']);
    expect(names(['scripts/package-npm.mjs'])).toEqual(['unit-scripts', 'package-syntax']);
    expect(names(['scripts/lib/npm-payload.mjs'])).toEqual(['unit-scripts', 'package-syntax']);
    expect(names(['packages/launcher/lib/start.mjs', 'apps/desktop/src/App.svelte'])).toEqual(['svelte-check', 'desktop-tsc', 'unit-ui', 'unit-launcher']);
  });

  it('syntax-checks the landing script when only it changes', () => {
    expect(names(['scripts/worktree.mjs'])).toEqual(['unit-engine', 'unit-ui', 'integration-landing', 'script-syntax']);
    expect(names(['apps/engine/test/landing-batch.integration.test.ts'])).toEqual(['integration-landing']);
    expect(names(['apps/engine/test/landing-batch-recovery.integration.test.ts'])).toEqual(['integration-landing']);
    expect(names(['apps/engine/test/helpers/landing-fixture.ts'])).toEqual(['integration-landing']);
  });

  it('runs only the integration files of the area an engine change is in, plus the smoke test', () => {
    expect(integrationFilesFor(['apps/engine/src/reviews.ts'])).toEqual([...SMOKE, 'reviews.integration.test.ts']);
    expect(integrationFilesFor(['apps/engine/src/features/hooks/run.ts', 'apps/engine/src/user-memory.ts', 'apps/desktop/src/a.ts'])).toEqual([
      ...SMOKE, 'hooks.integration.test.ts', 'user-memory.integration.test.ts',
    ]);
    const step = checksFor(['apps/engine/src/reviews.ts']).steps.find((item: { name: string }) => item.name === 'integration');
    expect(step.args).toEqual(['scripts/chat-suite.mjs', 'integration-engine', ...SMOKE.map((file) => `test/${file}`), 'test/reviews.integration.test.ts']);
  });

  it('names only integration files that exist, and every engine file in the smoke set', () => {
    // A renamed test file would drop out of the narrowed runs without a sound: vitest ignores a filter that matches nothing.
    const sources = ['features/openspec/index.ts', 'features/hooks/run.ts', 'git.ts', 'reviews.ts', 'user-memory.ts', 'resilience.ts', 'mcp.ts', 'copilot/session.ts'];
    for (const source of sources) {
      const files: string[] = integrationFilesFor([`apps/engine/src/${source}`]);
      expect(files.length).toBeGreaterThan(SMOKE.length);
      expect(files.filter((file) => !fs.existsSync(path.join(import.meta.dirname, file)))).toEqual([]);
    }
    expect(fs.readdirSync(import.meta.dirname).filter((file) => /^engine(-\w+)?\.integration\.test\.ts$/.test(file)).sort()).toEqual(SMOKE);
  });

  it('runs every integration file when any changed engine file is outside a known area, or the change is shared', () => {
    expect(integrationFilesFor(['apps/engine/src/reviews.ts', 'apps/engine/src/server.ts'])).toBeNull();
    expect(integrationFilesFor(['apps/engine/src/reviews.ts', 'packages/protocol/src/index.ts'])).toBeNull();
    expect(integrationFilesFor(['apps/engine/src/reviews.ts', 'apps/engine/test/helpers/engine.ts'])).toBeNull();
    expect(checksFor(['apps/engine/src/server.ts']).steps.find((item: { name: string }) => item.name === 'integration').args).toEqual(['scripts/chat-suite.mjs', 'integration-engine']);
  });

  it('keeps four workers for integration and splits the free cores between the CPU-bound suites', () => {
    // One suite on an idle machine keeps vitest's default.
    expect(testWorkers(checksFor(['apps/desktop/src/a.ts']), 6)).toEqual({});
    expect(testWorkers(checksFor(['docs/a.md']), 6)).toEqual({});
    // Engine: one core for the type checker, one for integration, the rest for the unit tests.
    expect(testWorkers(checksFor(['apps/engine/src/server.ts']), 6)).toEqual({ integration: 4, 'unit-engine': 4 });
    expect(testWorkers(checksFor(['package.json']), 6)).toEqual({ integration: 4, 'integration-landing': 2, 'unit-engine': 2, 'unit-ui': 2 });
    // A machine other sessions keep busy: integration waits rather than computes, and the longest suite keeps two.
    expect(testWorkers(checksFor(['apps/engine/src/server.ts']), 6, 6)).toEqual({ integration: 4, 'unit-engine': 2 });
    expect(testWorkers(checksFor(['package.json']), 6, 6)).toEqual({ integration: 4, 'integration-landing': 1, 'unit-engine': 2, 'unit-ui': 1 });
    expect(testWorkers(checksFor(['apps/desktop/src/a.ts']), 6, 5)).toEqual({ 'unit-ui': 1 });
    expect(testWorkers(checksFor(['apps/engine/src/server.ts']), 2).integration).toBe(2);
  });

  it('reads the failed test files from vitest output', () => {
    expect(failedTestFile(' FAIL  test/reviews.test.ts > review workspaces > reuses a folder')).toBe('test/reviews.test.ts');
    expect(failedTestFile(' FAIL  src/lib/a.test.ts')).toBe('src/lib/a.test.ts');
    expect(failedTestFile('AssertionError: FAIL  test/a.test.ts')).toBeNull();
    expect(failedTestFile(' ✓ test/reviews.test.ts (61 tests)')).toBeNull();
  });

  it('retries only the test files that failed, and nothing that cannot be a flake', () => {
    const step = (name: string) => checksFor(['package.json']).steps.find((item: { name: string }) => item.name === name);
    expect(retryOf(step('unit-engine'), { failedFiles: ['test/a.test.ts'] }).args).toEqual(['scripts/chat-suite.mjs', 'unit-engine', 'test/a.test.ts']);
    // A narrowed integration run repeats the failed file, not its whole selection.
    const narrowed = checksFor(['apps/engine/src/reviews.ts']).steps.find((item: { name: string }) => item.name === 'integration');
    expect(retryOf(narrowed, { failedFiles: ['test/reviews.integration.test.ts'] }).args).toEqual(['scripts/chat-suite.mjs', 'integration-engine', 'test/reviews.integration.test.ts']);
    expect(retryOf(step('unit-engine'), { failedFiles: ['a', 'b', 'c', 'd'].map((name) => `test/${name}.test.ts`) })).toBeNull();
    expect(retryOf(step('integration'), { failedFiles: ['test/a.test.ts'], timedOut: true })).toBeNull();
    expect(retryOf(step('unit-engine'), { failedFiles: ['test/a.test.ts'], output: 'Unhandled Errors' })).toBeNull();
    expect(retryOf(step('svelte-check'), { output: 'Error: Type string is not assignable' })).toBeNull();
    const typecheck = step('engine-typecheck');
    expect(retryOf(typecheck, { output: 'EPERM: operation not permitted' })).toBe(typecheck);
  });

  it('ignores hooks Git only runs on push when deciding to batch', () => {
    expect(landingHooks(['pre-push', 'pre-push.sample', 'pre-commit.sample', 'update'])).toEqual([]);
    expect(landingHooks(['pre-push', 'post-checkout', 'pre-rebase'])).toEqual(['post-checkout', 'pre-rebase']);
  });
});
