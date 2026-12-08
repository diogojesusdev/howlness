/**
 * Bundles the engine once for the test runs. Starting the TS source through
 * tsx costs 10s+ per suite; the bundle starts in well under a second.
 */
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const bundlePath = path.join(root, '.test-tmp', 'engine-test.mjs');

const external = ['@earendil-works/*', 'ws', 'mammoth', 'xlsx', 'jszip', 'pdfjs-dist', 'playwright-core', 'yaml'];

export async function buildTestEngine() {
  fs.mkdirSync(path.dirname(bundlePath), { recursive: true });
  await build({
    entryPoints: [path.join(root, 'apps', 'engine', 'src', 'main.ts')],
    bundle: true,
    platform: 'node',
    target: 'node22',
    format: 'esm',
    outfile: bundlePath,
    external,
    logLevel: 'warning',
    sourcemap: false,
  });
  return bundlePath;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const started = Date.now();
  const file = await buildTestEngine();
  console.log(`engine test bundle: ${path.relative(root, file)} (${Date.now() - started}ms)`);
}
