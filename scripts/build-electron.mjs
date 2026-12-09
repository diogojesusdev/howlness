/**
 * Builds the desktop shell once into apps/desktop/dist-electron.
 *   node scripts/build-electron.mjs [--sourcemap]
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { shellBuildOptions } from './lib/electron-build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
await build(shellBuildOptions(root, { sourcemap: process.argv.includes('--sourcemap') }));
