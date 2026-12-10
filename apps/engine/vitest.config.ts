import { defineConfig } from 'vitest/config';

// Fast, hermetic tests only: no engine boot, no network, no browser.
// The list is explicit: other work in this repo may add its own test files and
// this suite must stay deterministic while that lands.
export default defineConfig({
  test: {
    include: [
      'test/permissions.test.ts',
      'test/files.test.ts',
      'test/notes.test.ts',
      'test/store.test.ts',
      'test/memory.test.ts',
      'test/timeline.test.ts',
      'test/core.test.ts',
      'test/migration-harness.test.ts',
      'test/plan.test.ts',
      'test/rich.test.ts',
      'test/ui-tools.test.ts',
      'test/session-tools.test.ts',
      'test/skills.test.ts',
      'test/agents.test.ts',
      'test/asset-github.test.ts',
      'test/mcp.test.ts',
      'test/mcp-probe.test.ts',
      'test/mcp-kubernetes.test.ts',
      'test/configure.test.ts',
      'test/bulk-import.test.ts',
      'test/reviews.test.ts',
      'test/openspec/*.test.ts',
    ],
    environment: 'node',
    setupFiles: ['test/helpers/no-copilot-home.ts'],
    testTimeout: 10_000,
  },
});
