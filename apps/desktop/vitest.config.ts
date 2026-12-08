import { defineConfig } from 'vitest/config';

// Pure logic of the SPA (parsers, formatting, policies). No browser needed.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
    environment: 'node',
    testTimeout: 5000,
  },
});
