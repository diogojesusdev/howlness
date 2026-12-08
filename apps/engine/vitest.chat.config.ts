import { defineConfig } from 'vitest/config';

// Fast, hermetic unit tests for the engine (no boot, no network, no browser).
// Kept separate from vitest.config.ts while other work shares this repository.
export default defineConfig({
  test: {
    include: [
      'test/permissions.test.ts',
      'test/files.test.ts',
      'test/timeline.test.ts',
      'test/core.test.ts',
      'test/ui-tools.test.ts',
    ],
    environment: 'node',
    testTimeout: 10_000,
  },
});
