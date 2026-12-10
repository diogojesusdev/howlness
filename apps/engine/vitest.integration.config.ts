import { defineConfig } from 'vitest/config';

// Boots a real engine per file with the deterministic mock provider.
// Keep in step with `integration()` in scripts/chat-suite.mjs, which is what `npm run verify` runs.
// ui-browser and ui-agent drive a real Chrome: slow, and not part of the gate.
export default defineConfig({
  test: {
    include: ['test/**/*.integration.test.ts'],
    exclude: ['**/node_modules/**', '**/ui-browser.integration.test.ts', '**/ui-agent.integration.test.ts'],
    environment: 'node',
    setupFiles: ['test/helpers/no-copilot-home.ts'],
    testTimeout: 90_000,
    hookTimeout: 90_000,
    fileParallelism: true,
    maxWorkers: 4,
  },
});
