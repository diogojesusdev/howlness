/**
 * Builds the engine for the desktop bundle: one bundled main.mjs plus the
 * production dependencies it keeps external (PI, ws, document extractors).
 *
 * Run before `tauri build`:  node scripts/package-engine.mjs
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'apps', 'desktop', 'src-tauri', 'resources', 'engine');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const esbuild = path.join(root, 'node_modules', 'esbuild', 'bin', 'esbuild');
const external = ['@earendil-works/*', 'ws', 'mammoth', 'xlsx', 'jszip', 'pdfjs-dist', 'playwright-core', 'yaml'];
execFileSync(esbuild, [
  path.join(root, 'apps', 'engine', 'src', 'main.ts'),
  '--bundle',
  '--platform=node',
  '--target=node22',
  '--format=esm',
  '--outfile=' + path.join(out, 'main.mjs'),
  ...external.map((name) => `--external:${name}`),
], { stdio: 'inherit' });

const enginePackage = JSON.parse(fs.readFileSync(path.join(root, 'apps', 'engine', 'package.json'), 'utf8'));
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify({
  name: 'howlness-engine-bundle',
  private: true,
  type: 'module',
  dependencies: enginePackage.dependencies,
}, null, 2));

console.log('installing production dependencies…');
execFileSync('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: out, stdio: 'inherit', shell: true });
console.log(`engine packaged in ${out}`);
