/**
 * Builds the engine for the desktop bundle: one bundled main.mjs plus the
 * production dependencies it keeps external (PI, ws, document extractors).
 *
 * Run by `npm run package` before electron-builder:  node scripts/package-engine.mjs
 * The installed app runs it on Electron's own Node (ELECTRON_RUN_AS_NODE), so no Node install is needed.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'apps', 'desktop', 'build', 'engine');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });

const esbuild = path.join(root, 'node_modules', 'esbuild', 'bin', 'esbuild');
// esbuild is only used by the harness's build probe, which an installed build never reaches (it has no checkout).
const external = ['@earendil-works/*', 'ws', 'mammoth', 'xlsx', 'jszip', 'pdfjs-dist', 'playwright-core', 'yaml', 'esbuild'];
// Run the bin through node: on Windows it is an extensionless script, which cannot be spawned directly.
execFileSync(process.execPath, [esbuild,
  path.join(root, 'apps', 'engine', 'src', 'main.ts'),
  '--bundle',
  '--platform=node',
  '--target=node22',
  '--format=esm',
  '--outfile=' + path.join(out, 'main.mjs'),
  ...external.map((name) => `--external:${name}`),
], { stdio: 'inherit' });

const enginePackage = JSON.parse(fs.readFileSync(path.join(root, 'apps', 'engine', 'package.json'), 'utf8'));
// Workspace packages (@howlness/protocol) are bundled into main.mjs and are not on the registry, so they must not be installed.
const dependencies = Object.fromEntries(Object.entries(enginePackage.dependencies).filter(([name]) => !name.startsWith('@howlness/')));
fs.writeFileSync(path.join(out, 'package.json'), JSON.stringify({
  name: 'howlness-engine-bundle',
  private: true,
  type: 'module',
  dependencies,
}, null, 2));

console.log('installing production dependencies…');
execFileSync('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: out, stdio: 'inherit', shell: true });
console.log(`engine packaged in ${out}`);
