import { defineConfig } from 'vitest/config';

// One booted engine for the whole engine+chat integration file, plus the UI
// suites (each boots its own fixture app and browser; both skip without Chrome).
// Kept separate from vitest.integration.config.ts while other work shares this repository.
export default defineConfig({
  test: {
    include: [
      'test/engine.integration.test.ts',
      'test/ui-browser.integration.test.ts',
      'test/ui-agent.integration.test.ts',
    ],
    environment: 'node',
    testTimeout: 90_000,
    hookTimeout: 90_000,
    fileParallelism: false,
  },
});
