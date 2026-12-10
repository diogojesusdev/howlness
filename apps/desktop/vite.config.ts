import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { svelte } from '@sveltejs/vite-plugin-svelte';

// Vite serves the SPA in dev (browser or the Electron window). The engine runs separately.
// HOWLNESS_UI_PORT lets parallel sessions (one worktree each) serve the app at
// the same time; 1420 stays the default so nothing else has to change.
const uiPort = Number(process.env.HOWLNESS_UI_PORT ?? 1420);
const checkoutRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export default defineConfig({
  plugins: [svelte()],
  // Each checkout keeps its own pre-bundled dependencies. The default (node_modules/.vite) is shared by every
  // worktree, since they link the primary's node_modules, and Vite's cache key includes the root: one worktree's
  // dev server would throw away the primary's cache, and the next launch re-bundles everything (~30 s).
  cacheDir: path.join(checkoutRoot, '.dev-cache', 'vite'),
  clearScreen: false,
  server: {
    port: uiPort,
    strictPort: true,
    // Transform the entry and its imports as soon as the server starts, so the first page load is not the one that pays for it.
    warmup: { clientFiles: ['./src/main.ts'] },
    watch: { ignored: ['**/electron/**', '**/dist-electron/**', '**/release/**', '**/build/**'] },
  },
  envPrefix: ['VITE_'],
  build: {
    target: 'es2022',
    sourcemap: false,
  },
});
