import { defineConfig } from 'vitest/config';

// Pure logic of the SPA (parsers, formatting, policies) and of the desktop shell's
// engine supervisor. No browser and no Electron needed.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'electron/**/*.test.ts'],
    environment: 'node',
    testTimeout: 5000,
  },
});
