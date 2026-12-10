import { defineConfig } from 'vitest/config';

// Pure logic of the SPA (parsers, formatting, policies) and of the desktop shell's
// engine supervisor. No browser and no Electron needed.
// Keep in step with the UI half of `unit()` in scripts/chat-suite.mjs.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'electron/**/*.test.ts'],
    environment: 'node',
    testTimeout: 5000,
  },
});
