import { describe, expect, it } from 'vitest';
// @ts-expect-error plain .mjs script module, no declarations
import { checksFor, scopeOf } from '../../../scripts/lib/landing-checks.mjs';

const names = (files: string[]): string[] => checksFor(files).steps.map((step: { name: string }) => step.name);

describe('landing checks', () => {
  it('runs nothing for docs, plans and workflow files', () => {
    expect(names(['README.md', 'docs/PLAN.md', 'agents-todo/x/plan.md', '.github/workflows/release.yml'])).toEqual([]);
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
  });
});
