/**
 * The desktop dev loop: Vite for the page, esbuild --watch for the shell, and
 * the Electron window. The shell starts the engine itself (on Electron's own
 * Node, like the installed app), so nothing else has to be running.
 *
 *   npm run app                      OpenRouter (key from Settings or OPENROUTER_API_KEY)
 *   npm run app:mock                 deterministic mock provider, no key
 *   node scripts/dev-electron.mjs --auto-relaunch
 *                                    also restart the window whenever the shell is rebuilt
 *
 * Page edits hot-reload through Vite. A rebuilt preload reloads the page. A rebuilt
 * main process is NOT applied on its own (it would drop a running session): the
 * harness banner offers "Relaunch & apply", or pass --auto-relaunch while you edit
 * the shell by hand. The shell exits with code 75 to ask this script to start it again.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { context } from 'esbuild';
import { shellBuildOptions } from './lib/electron-build.mjs';
import { engineBuildOptions } from './lib/engine-build.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktop = path.join(root, 'apps', 'desktop');
const args = new Set(process.argv.slice(2));
const fake = args.has('--fake') || process.env.HOWLNESS_FAKE_MODEL === '1';
const autoRelaunch = args.has('--auto-relaunch');
const uiPort = Number(process.env.HOWLNESS_UI_PORT ?? 1420);
const RELAUNCH_EXIT_CODE = 75;

let electronPath;
try {
  electronPath = createRequire(import.meta.url)('electron');
} catch (error) {
  console.error(`Electron is not installed: ${error instanceof Error ? error.message : error}\n`
    + 'Run npm install. Behind a proxy that blocks GitHub, set ELECTRON_MIRROR (or ELECTRON_CUSTOM_DIR) first.');
  process.exit(1);
}

console.log(`howlness desktop dev · ${fake ? 'mock model' : 'OpenRouter'} · page http://localhost:${uiPort} · launcher node ${process.version}`);

// ---------- build the shell, and keep it built ----------
let building = Promise.resolve();
let electron = null;
let stopping = false;
let intentionalRestart = false;

const options = shellBuildOptions(root, { sourcemap: true });
const watchPlugin = (name, onRebuilt) => ({
  name: `rebuilt-${name}`,
  setup(build) {
    let first = true;
    let release = () => {};
    build.onStart(() => {
      building = new Promise((resolve) => { release = resolve; });
    });
    build.onEnd((result) => {
      release();
      if (first) { first = false; return; }
      if (result.errors.length === 0) onRebuilt();
    });
  },
});
const contexts = await Promise.all(['main', 'preload'].map((name) => context({
  ...options,
  entryPoints: { [name]: options.entryPoints[name] },
  plugins: [watchPlugin(name, () => (name === 'preload' ? electron?.send?.('howlness:reload-window') : autoRelaunchNow()))],
})));
for (const ctx of contexts) {
  const result = await ctx.rebuild();
  if (result.errors.length) { console.error('The desktop shell does not build.'); process.exit(1); }
}
for (const ctx of contexts) await ctx.watch();

// ---------- the engine, bundled ----------
// Starting the TypeScript sources through tsx costs ~2s more on every boot than starting one bundle.
// The bundle is rebuilt on every change, so an engine restart still picks the latest source up.
const engineBundle = path.join(root, '.dev-cache', 'engine.mjs');
let useEngineBundle = false;
try {
  const engineContext = await context(engineBuildOptions(root, engineBundle));
  const built = await engineContext.rebuild();
  useEngineBundle = built.errors.length === 0 && fs.existsSync(engineBundle);
  if (useEngineBundle) {
    await engineContext.watch();
    contexts.push(engineContext);
  }
} catch (error) {
  const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
  console.error(`howlness: the engine bundle did not build (${reason}); starting the sources through tsx instead.`);
}

// ---------- Vite ----------
const vite = spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')], {
  cwd: desktop,
  env: { ...process.env, HOWLNESS_UI_PORT: String(uiPort) },
  stdio: 'inherit',
});
vite.on('exit', (code) => {
  if (!stopping) { console.error(`Vite exited with ${code}.`); shutdown(code || 1); }
});

// The window does not wait for Vite: it shows its loader and loads the page as soon as the server answers.

// ---------- Electron ----------
let restarts = 0;
function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

function startElectron() {
  // A shell that has ELECTRON_RUN_AS_NODE set (some terminals do) would start as plain Node and show nothing.
  const env = { ...process.env, HOWLNESS_DEV_URL: `http://localhost:${uiPort}`, HOWLNESS_LAUNCHER: '1' };
  delete env.ELECTRON_RUN_AS_NODE;
  if (fake) env.HOWLNESS_FAKE_MODEL = '1';
  if (useEngineBundle) env.HOWLNESS_DEV_ENGINE = engineBundle;
  const child = spawn(electronPath, ['.'], { cwd: desktop, env, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
  electron = child;
  const settled = setTimeout(() => { restarts = 0; }, 20_000);
  child.on('exit', async (code) => {
    clearTimeout(settled);
    if (electron === child) electron = null;
    if (stopping) return;
    if (code === RELAUNCH_EXIT_CODE || intentionalRestart) {
      intentionalRestart = false;
      restarts += 1;
      if (restarts > 5) {
        console.error('howlness: the shell asked to restart too often; stopping. Fix the code, then run npm run app again.');
        shutdown(1);
        return;
      }
      console.log('howlness: applying the shell change (starting the window again)…');
      await building; // never start from a half-written bundle
      startElectron();
      return;
    }
    // The window was quit (tray → Quit), or a second copy left because one is already running.
    shutdown(code ?? 0);
  });
}

function autoRelaunchNow() {
  if (!autoRelaunch || !electron) return;
  intentionalRestart = true;
  killTree(electron);
}

function shutdown(code = 0) {
  if (stopping) return;
  stopping = true;
  killTree(electron);
  killTree(vite);
  for (const ctx of contexts) void ctx.dispose();
  setTimeout(() => process.exit(code), 300);
}
process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

if (!fs.existsSync(path.join(desktop, 'dist-electron', 'main.cjs'))) {
  console.error('dist-electron/main.cjs was not built.');
  shutdown(1);
} else {
  startElectron();
}
