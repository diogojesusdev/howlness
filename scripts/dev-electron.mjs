/**
 * The desktop dev loop: Vite for the page, esbuild --watch for the shell, and
 * the Electron window. The shell starts the engine itself (on Electron's own
 * Node, like the installed app), so nothing else has to be running.
 *
 *   npm run app                      OpenRouter (key from Settings or OPENROUTER_API_KEY)
 *   npm run app:mock                 deterministic mock provider, no key
 *   node scripts/dev-electron.mjs --auto-relaunch
 *                                    also restart the window whenever the shell is rebuilt
 *   node scripts/dev-electron.mjs --built
 *                                    (the desktop shortcut) load a built copy of the page when it is current, like
 *                                    the installed app does, instead of waiting for Vite to compile it; see lib/dev-page.mjs
 *
 * Page edits hot-reload through Vite. A rebuilt preload reloads the page. A rebuilt
 * main process is NOT applied on its own (it would drop a running session): pass
 * --auto-relaunch to have the window restarted on every shell rebuild.
 *
 * A rebuilt engine bundle is NOT applied on its own either, and for the same reason in the stronger form: every
 * session runs inside the engine process, so restarting it marks each turn in flight as interrupted ("the app
 * stopped while it was working"). landings rewrite apps/engine/src while agents are working, so the bundle is
 * rebuilt and the running engine left alone; the next launch, or the tray's Restart harness, starts the new one.
 * See lib/engine-bundle.mjs.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { shellBuildOptions } from './lib/electron-build.mjs';
import { watchEngineBundle } from './lib/engine-bundle.mjs';
import { ensureDependencies } from './lib/installed-deps.mjs';
import { keepPageBuilt, pageDirs, pageIsFresh } from './lib/dev-page.mjs';
import { listenForShow } from './lib/dev-running.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktop = path.join(root, 'apps', 'desktop');
const args = new Set(process.argv.slice(2));
const fake = args.has('--fake') || process.env.HOWLNESS_FAKE_MODEL === '1';
const autoRelaunch = args.has('--auto-relaunch');
const builtMode = args.has('--built');
const uiPort = Number(process.env.HOWLNESS_UI_PORT ?? 1420);

// A landing that adds or upgrades a package changes package-lock.json, not this checkout's node_modules. Started on
// the old tree, Vite cannot resolve the new imports and the window waits on a page that cannot mount. The desktop
// shortcut (dev-launch.mjs) has already done this, so there it is a few file reads. Before esbuild and Electron are
// loaded, so the install can replace them.
ensureDependencies(root);
// Answer the desktop shortcut's "show the window" request (dev-launch.mjs) without starting another Electron.
const showListener = listenForShow(root, () => {
  try { electron?.send?.('howlness:show-window'); } catch { /* the window is restarting; it shows itself */ }
});
const { context } = await import('esbuild');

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

// ---------- the page ----------
// --built: when the page was already built from exactly these sources, the window loads that copy and Vite is not
// started at all. Otherwise (first launch, or the sources changed since) this launch falls back to Vite, and the
// copy is rebuilt in the background for the next one.
const servedPage = builtMode && pageIsFresh(root);
if (builtMode) console.log(servedPage ? 'howlness: loading the built page' : 'howlness: the built page is out of date; using Vite this time and rebuilding it in the background');

// ---------- Vite ----------
// Started first: it is the slowest part of a launch, and nothing it does depends on the builds below.
const vite = servedPage ? null : spawn(process.execPath, [path.join(root, 'node_modules', 'vite', 'bin', 'vite.js')], {
  cwd: desktop,
  env: { ...process.env, HOWLNESS_UI_PORT: String(uiPort) },
  stdio: 'inherit',
  // Under the desktop launcher this loop has no console, so Windows would give Vite a visible one of its own.
  windowsHide: true,
});
vite?.on('exit', (code) => {
  if (!stopping) { console.error(`Vite exited with ${code}.`); shutdown(code || 1); }
});
// The window does not wait for Vite: it shows its loader and loads the page as soon as the server answers.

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
const contexts = [];
contexts.push(...await Promise.all(['main', 'preload'].map((name) => context({
  ...options,
  entryPoints: { [name]: options.entryPoints[name] },
  plugins: [watchPlugin(name, () => (name === 'preload' ? electron?.send?.('howlness:reload-window') : autoRelaunchNow()))],
}))));
for (const ctx of contexts) {
  const result = await ctx.rebuild();
  if (result.errors.length) { console.error('The desktop shell does not build.'); killTree(vite); process.exit(1); }
}
for (const ctx of contexts) await ctx.watch();

// ---------- the engine, bundled ----------
// Starting the TypeScript sources through tsx costs ~2s more on every boot than starting one bundle.
// The bundle is rebuilt on every change so that the next launch starts the latest source; a rebuild never restarts
// the engine, because that would kill every turn in flight (lib/engine-bundle.mjs says why in full).
let engineBundle = null;
try {
  engineBundle = await watchEngineBundle(root);
} catch (error) {
  const reason = error instanceof Error ? error.message.split('\n')[0] : String(error);
  console.error(`howlness: the engine bundle did not build (${reason})`);
}
const useEngineBundle = engineBundle !== null;
if (!useEngineBundle) console.error('howlness: starting the engine from the TypeScript sources through tsx instead.');

// ---------- Electron ----------
function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
  else child.kill('SIGKILL');
}

function startElectron() {
  // A shell that has ELECTRON_RUN_AS_NODE set (some terminals do) would start as plain Node and show nothing.
  const env = { ...process.env, ...(servedPage ? { HOWLNESS_PAGE_DIR: pageDirs(root).page } : { HOWLNESS_DEV_URL: `http://localhost:${uiPort}` }) };
  delete env.ELECTRON_RUN_AS_NODE;
  env.HOWLNESS_LAUNCH_NODE = process.execPath;
  if (fake) env.HOWLNESS_FAKE_MODEL = '1';
  if (useEngineBundle) env.HOWLNESS_DEV_ENGINE = engineBundle.bundle;
  const child = spawn(electronPath, ['.'], { cwd: desktop, env, stdio: ['inherit', 'inherit', 'inherit', 'ipc'] });
  electron = child;
  // Once the window has its page, keep the built copy current (never while the window is still starting).
  child.on('message', (message) => {
    if (message === 'howlness:page-loaded') startKeepingPageBuilt();
  });
  child.on('error', (error) => {
    console.error(`Electron failed to start: ${error.message}`);
    shutdown(1);
  });
  child.on('exit', async (code, signal) => {
    if (electron === child) electron = null;
    if (stopping) return;
    // A crash before the shell logs anything would otherwise leave no trace in the log at all.
    if (!intentionalRestart && (signal || code)) console.error(`howlness: Electron exited with ${signal ?? describeExitCode(code)}.`);
    if (intentionalRestart) {
      intentionalRestart = false;
      console.log('howlness: restarting the window after a shell rebuild…');
      await building; // never start from a half-written bundle
      startElectron();
      return;
    }
    // The window was quit (tray → Quit), or a second copy left because one is already running.
    shutdown(code ?? 0);
  });
}

// Windows reports crash statuses as negative int32s: show them as the NTSTATUS hex that a search finds (0x80000003).
function describeExitCode(code) {
  return code < 0 ? `code ${code} (0x${(code >>> 0).toString(16).toUpperCase()})` : `code ${code}`;
}

let pageKeeper = null;
function startKeepingPageBuilt() {
  if (!builtMode || pageKeeper || stopping) return;
  pageKeeper = keepPageBuilt(root, {
    // Only a window that is showing the built copy needs telling; one on Vite has already hot-reloaded itself.
    onBuilt: () => { if (servedPage) electron?.send?.('howlness:reload-window'); },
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
  void showListener.close();
  pageKeeper?.stop();
  killTree(electron);
  killTree(vite);
  engineBundle?.stop();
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
