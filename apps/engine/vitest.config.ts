import { defineConfig } from 'vitest/config';

// Fast, hermetic tests only: no engine boot, no network, no browser.
// Globs, not a list: a file that has to be named by hand is a file that gets forgotten.
// Keep in step with `unit()` in scripts/chat-suite.mjs, which is what `npm run verify` runs.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    exclude: ['**/node_modules/**', '**/*.integration.test.ts'],
    environment: 'node',
    setupFiles: ['test/helpers/no-copilot-home.ts'],
    testTimeout: 60_000,
    hookTimeout: 60_000,
  },
});
