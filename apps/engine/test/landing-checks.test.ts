import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script module, no declarations
import { checksFor, integrationFilesFor, landingHooks, scopeOf, testWorkers } from '../../../scripts/lib/landing-checks.mjs';

const names = (files: string[]): string[] => checksFor(files).steps.map((step: { name: string }) => step.name);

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
    expect(scopeOf('packages/protocol/src/index.ts')).toBe('shared');
    expect(scopeOf('scripts/chat-suite.mjs')).toBe('shared');
    expect(names(['package.json'])).toEqual(['engine-typecheck', 'svelte-check', 'desktop-tsc', 'unit-engine', 'unit-ui', 'integration', 'integration-landing']);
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
    expect(integrationFilesFor(['apps/engine/src/reviews.ts'])).toEqual(['engine.integration.test.ts', 'reviews.integration.test.ts']);
    expect(integrationFilesFor(['apps/engine/src/features/hooks/run.ts', 'apps/engine/src/user-memory.ts', 'apps/desktop/src/a.ts'])).toEqual([
      'engine.integration.test.ts', 'hooks.integration.test.ts', 'user-memory.integration.test.ts',
    ]);
    const step = checksFor(['apps/engine/src/reviews.ts']).steps.find((item: { name: string }) => item.name === 'integration');
    expect(step.args).toEqual(['scripts/chat-suite.mjs', 'integration-engine', 'test/engine.integration.test.ts', 'test/reviews.integration.test.ts']);
  });

  it('runs every integration file when any changed engine file is outside a known area, or the change is shared', () => {
    expect(integrationFilesFor(['apps/engine/src/reviews.ts', 'apps/engine/src/server.ts'])).toBeNull();
    expect(integrationFilesFor(['apps/engine/src/reviews.ts', 'packages/protocol/src/index.ts'])).toBeNull();
    expect(integrationFilesFor(['apps/engine/src/reviews.ts', 'apps/engine/test/helpers/engine.ts'])).toBeNull();
    expect(checksFor(['apps/engine/src/server.ts']).steps.find((item: { name: string }) => item.name === 'integration').args).toEqual(['scripts/chat-suite.mjs', 'integration-engine']);
  });

  it('splits the free cores between all the suites a landing runs at once', () => {
    // One suite on an idle machine keeps vitest's default.
    expect(testWorkers(checksFor(['apps/desktop/src/a.ts']), 6)).toBeNull();
    expect(testWorkers(checksFor(['docs/a.md']), 6)).toBeNull();
    // Engine: unit-engine + integration, one core for the type checker.
    expect(testWorkers(checksFor(['apps/engine/src/server.ts']), 12)).toBe(5);
    // Shared: four suites (integration-landing included) on six cores.
    expect(testWorkers(checksFor(['package.json']), 6)).toBe(2);
    expect(testWorkers(checksFor(['package.json']), 2)).toBe(2);
    // A machine other sessions keep busy gets fewer workers, a single suite included.
    expect(testWorkers(checksFor(['package.json']), 6, 6)).toBe(1);
    expect(testWorkers(checksFor(['apps/desktop/src/a.ts']), 6, 5)).toBe(1);
  });

  it('ignores hooks Git only runs on push when deciding to batch', () => {
    expect(landingHooks(['pre-push', 'pre-push.sample', 'pre-commit.sample', 'update'])).toEqual([]);
    expect(landingHooks(['pre-push', 'post-checkout', 'pre-rebase'])).toEqual(['post-checkout', 'pre-rebase']);
  });
});
