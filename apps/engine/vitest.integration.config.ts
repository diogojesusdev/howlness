import { defineConfig } from 'vitest/config';

// Boots a real engine per file with the deterministic mock provider.
// Explicit list for the same reason as vitest.config.ts.
export default defineConfig({
  test: {
    include: [
      'test/session.integration.test.ts',
      'test/chat-flows.integration.test.ts',
      'test/ui-browser.integration.test.ts',
      'test/ui-agent.integration.test.ts',
      'test/openspec.integration.test.ts',
      'test/openspec-orchestrator.integration.test.ts',
    ],
    environment: 'node',
    testTimeout: 90_000,
    hookTimeout: 90_000,
    fileParallelism: false,
  },
});
