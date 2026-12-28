import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { BrowserWindow, Menu, app, dialog, net, protocol, session, shell } from 'electron';
import { BrowserFrontend } from './browser.js';
import { CHECK_BOOT_FLAG, checkBoot } from './check-boot.js';
import { EngineSupervisor } from './engine.js';
import { WebBridge } from './web-bridge.js';
import { HiddenBrowser, isWebContents } from './web-renderer.js';
import { registerIpc } from './ipc.js';
import { KeyStore } from './keys.js';
import {
  APP_CSP,
  APP_ORIGIN,
  APP_SCHEME,
  appDetails,
  appUserModelId,
  buildLaunch,
  detectLayout,
  isAppUrl,
  isSafeExternalUrl,
  nextZoomLevel,
  npmRelaunchCommand,
  parseEdition,
  originOf,
  windowChrome,
  zoomActionForKey,
  type NodeStatus,
} from './logic.js';
import { bundledNodeStatus, inspectNode } from './runtime.js';
import { SPLASH_MAX_WAIT_MS, shouldRevealWindow, splashHtml } from './splash.js';
import { createTray } from './tray.js';
import { createAttentionBadge } from './badge.js';
import { launcherFromEnv } from './update-status.js';
import { UpdateManager } from './updates.js';
import { ViewPreferenceStore, type ViewPreference } from './view-preference.js';

/**
 * howlness desktop shell: one window, a tray, the engine as a supervised child
 * process. Everything the page may ask of it goes through preload.ts / ipc.ts.
 */

// dist-electron/main.cjs sits next to dist/ (the built page) and build/ (icons).
const appDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(appDir, '..', '..');
// installer (NSIS build), npm (the howlness-app payload under the launcher) or dev (a checkout): see detectLayout().
const layout = detectLayout({
  packaged: app.isPackaged,
  hasBundledEngine: fs.existsSync(path.join(appDir, 'engine', 'main.mjs')),
  forced: process.env.HOWLNESS_LAYOUT,
});
// Installer and npm run the bundled engine and behave like a release; only dev has sources, tsx and devtools.
const released = layout !== 'dev';
// The Copilot-only payload says so in its package.json; the engine (a child process) reads it from the environment.
if (layout === 'npm') {
  let manifest: string | null = null;
  try {
    manifest = fs.readFileSync(path.join(appDir, 'package.json'), 'utf8');
  } catch {
    // an unreadable manifest means the full edition
  }
  if (parseEdition(manifest) === 'copilot') process.env.HOWLNESS_EDITION = 'copilot';
}
const checkBootRequested = process.argv.includes(CHECK_BOOT_FLAG);
// Development only: in a released build this would make an arbitrary origin a trusted IPC frame.
const devUrl = !released ? process.env.HOWLNESS_DEV_URL?.trim() || null : null;
const hiddenE2e = !released && process.env.HOWLNESS_E2E_HIDDEN === '1';
// Startup timing, printed in development or with HOWLNESS_TRACE_STARTUP=1: ms since this process started.
const traceStartup = process.env.HOWLNESS_TRACE_STARTUP === '1' || !released;
function trace(label: string): void {
  if (traceStartup) console.error(`[startup] ${Math.round(process.uptime() * 1000)}ms ${label}`);
}
const customNode = process.env.HOWLNESS_NODE?.trim() || null;

protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);

// The engine's data directory keeps the name of the app's original bundle id (com.howlness.app), so existing
// sessions, logs and attachments carry over. Chromium's own files go in a subfolder.
// Development only: scripts/dev-electron.mjs --built serves a copy of the page it built outside dist/, exactly as the
// installed app serves dist/ (app://howlness, with the CSP), instead of a Vite dev server.
const pageDir = !released && process.env.HOWLNESS_PAGE_DIR?.trim() ? path.resolve(process.env.HOWLNESS_PAGE_DIR.trim()) : path.join(appDir, 'dist');
const userData = process.env.HOWLNESS_USER_DATA?.trim() || path.join(app.getPath('appData'), 'com.howlness.app');
// What the user adds (agents, skills, MCP servers, agentic hooks) lives in ~/.howlness; a throwaway data folder
// (HOWLNESS_USER_DATA) gets a throwaway home inside it, so a test copy never touches the real one.
const userHome = process.env.HOWLNESS_HOME?.trim()
  || (process.env.HOWLNESS_USER_DATA?.trim() ? path.join(userData, 'home') : path.join(os.homedir(), '.howlness'));
app.setPath('userData', userData);
app.setPath('sessionData', path.join(userData, 'electron'));
app.setName('howlness');
// Taskbar grouping: see appUserModelId() and setTaskbarDetails().
app.setAppUserModelId(appUserModelId(released));

const cdpPort = process.env.HOWLNESS_CDP_PORT?.trim();
if (cdpPort && !released) app.commandLine.appendSwitch('remote-debugging-port', cdpPort);

let mainWindow: BrowserWindow | null = null;
let quitting = false;
let tray: ReturnType<typeof createTray> = null;
// The taskbar, Dock or launcher marks for what needs the user (see attention.ts).
const badge = createAttentionBadge(() => mainWindow);
let supervisor: EngineSupervisor;
// The engine's hidden browser for web_search (see web-renderer.ts); its address reaches the engine through its environment.
const webBridge = new WebBridge(new HiddenBrowser());
let updates: UpdateManager;
let preferredView: ViewPreference = 'desktop';
let switchingView = false;
const viewStore = new ViewPreferenceStore(path.join(userData, 'interface.json'));
const browserFrontend = new BrowserFrontend(pageDir, devUrl, {
  token: () => supervisor?.current?.token ?? null,
  get: () => preferredView,
  set: (view, source) => switchView(view, source),
});
let zoomLevel = 0;
// The loader window, and what it waits for before the main window takes its place.
let splash: BrowserWindow | null = null;
let windowReadyAt: number | null = null;
let engineSettled = false;
let revealTimer: NodeJS.Timeout | null = null;

const origins = devUrl ? [originOf(devUrl) ?? devUrl] : [APP_ORIGIN];

function iconPath(): string {
  const name = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
  return layout === 'installer' ? path.join(process.resourcesPath, name) : path.join(appDir, 'build', name);
}

/** Gives a window the howlness taskbar icon and a relaunch command, so it groups with (and can be pinned as) howlness. */
function setTaskbarDetails(win: BrowserWindow): void {
  if (process.platform !== 'win32') return;
  const launcher = path.resolve(appDir, '..', '..', 'scripts', 'dev-launch.mjs');
  win.setAppDetails(appDetails({
    packaged: layout === 'installer',
    npm: layout === 'npm',
    npmRelaunch: npmRelaunchCommand(process.env.HOWLNESS_NODE_PATH, process.env.HOWLNESS_LAUNCHER),
    execPath: process.execPath,
    launcherNode: process.env.HOWLNESS_LAUNCH_NODE ?? null,
    iconPath: iconPath(),
    devLauncher: layout === 'dev' && fs.existsSync(launcher) ? launcher : null,
    fakeModel: process.env.HOWLNESS_FAKE_MODEL === '1',
  }));
}

function showWindow(): void {
  if (hiddenE2e) return;
  if (splash && !splash.isDestroyed()) {
    // Still starting: the main window appears by itself when it is ready.
    splash.focus();
    return;
  }
  if (!mainWindow || mainWindow.isDestroyed()) {
    mainWindow = createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

async function openBrowser(): Promise<void> {
  const info = await supervisor.engineInfo();
  await shell.openExternal(await browserFrontend.url(info));
}

function showPreferred(): void {
  if (preferredView === 'desktop') {
    showWindow();
    return;
  }
  void openBrowser().catch((error: unknown) => {
    showWindow();
    dialog.showErrorBox('Could not open howlness in the browser', error instanceof Error ? error.message : String(error));
  });
}

async function switchView(view: ViewPreference, source: ViewPreference): Promise<void> {
  if (switchingView) throw new Error('An interface switch is already in progress');
  switchingView = true;
  try {
    if (view === 'browser' && source === 'desktop') await openBrowser();
    viewStore.write(view);
    preferredView = view;
    mainWindow?.webContents.send('howlness:view-changed');
    if (view === 'browser') {
      if (splash && !splash.isDestroyed()) splash.close();
      mainWindow?.hide();
    } else {
      showWindow();
    }
  } finally {
    switchingView = false;
  }
}

function applyZoom(action: 'in' | 'out' | 'reset'): void {
  zoomLevel = nextZoomLevel(zoomLevel, action);
  mainWindow?.webContents.setZoomLevel(zoomLevel);
}

function nodeStatus(): NodeStatus {
  if (!released && customNode) return inspectNode(customNode);
  return bundledNodeStatus();
}

function createSplash(): BrowserWindow {
  const win = new BrowserWindow({
    title: 'howlness',
    width: 360,
    height: 230,
    frame: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    // In the taskbar, so a launch that another window covers can still be found rather than seeming to have vanished.
    skipTaskbar: false,
    // Shown at once, in the app's background colour: waiting for the first paint would add a second of nothing.
    show: !hiddenE2e,
    center: true,
    backgroundColor: '#1f1b18',
    icon: iconPath(),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, spellcheck: false },
  });
  setTaskbarDetails(win);
  win.webContents.once('did-finish-load', () => trace('splash painted'));
  win.on('closed', () => {
    if (splash === win) splash = null;
  });
  void win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(splashHtml())}`);
  return win;
}

function setSplashStatus(text: string): void {
  if (!splash || splash.isDestroyed()) return;
  void splash.webContents.executeJavaScript(`setStatus(${JSON.stringify(text)})`).catch(() => undefined);
}

/** Swaps the splash for the main window once the page is up and the engine has answered (or after a bounded wait). */
function revealMainWindow(): void {
  if (revealTimer) clearTimeout(revealTimer);
  revealTimer = null;
  if (preferredView === 'browser') return;
  const win = mainWindow;
  if (!win || win.isDestroyed()) return;
  if (!splash || splash.isDestroyed()) {
    if (!hiddenE2e && windowReadyAt !== null && !win.isVisible()) win.show();
    return;
  }
  const waitedMs = windowReadyAt === null ? 0 : Date.now() - windowReadyAt;
  if (!shouldRevealWindow({ windowReady: windowReadyAt !== null, engineSettled, waitedMs })) {
    if (windowReadyAt !== null) revealTimer = setTimeout(revealMainWindow, Math.max(50, SPLASH_MAX_WAIT_MS - waitedMs));
    return;
  }
  trace('main window revealed');
  if (!hiddenE2e) {
    win.show();
    win.focus();
  }
  splash.close();
  splash = null;
}

/** In development Vite may still be starting when the shell is; the loader covers the wait. */
async function waitForPage(url: string, timeoutMs = 90_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(1_500) });
      if (response.ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    title: 'howlness',
    width: 1320,
    height: 840,
    minWidth: 1000,
    minHeight: 620,
    show: false,
    autoHideMenuBar: true,
    icon: iconPath(),
    // No OS title bar: the page's top bar is the top of the window, with the native caption buttons over its right end
    // (or the native traffic lights on macOS); see windowChrome().
    ...windowChrome(process.platform),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: !hiddenE2e,
    },
  });
  setTaskbarDetails(win);
  win.once('ready-to-show', () => {
    trace('main window ready to show');
    windowReadyAt = Date.now();
    setSplashStatus(engineSettled ? 'Almost there…' : 'Starting the engine…');
    revealMainWindow();
  });
  win.webContents.once('did-finish-load', () => {
    trace('page loaded');
    // The dev launcher starts its background page build once the window is up, so the build never slows the launch.
    if (!released) process.send?.('howlness:page-loaded');
  });

  // Closing the window keeps the harness alive in the tray.
  win.on('close', (event) => {
    if (quitting) return;
    event.preventDefault();
    win.hide();
  });
  win.on('closed', () => {
    if (mainWindow === win) mainWindow = null;
  });
  // The taskbar button is made again when a window that was hidden to the tray is shown: give it its marks back.
  win.on('show', () => badge.reapply());

  const devtools = !released || process.env.HOWLNESS_DEVTOOLS === '1';
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const zoom = zoomActionForKey(input);
    if (zoom) {
      applyZoom(zoom);
      event.preventDefault();
      return;
    }
    if (devtools && (input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i'))) {
      win.webContents.toggleDevTools();
      event.preventDefault();
    }
  });

  if (devUrl) {
    setSplashStatus('Waiting for the dev server…');
    void waitForPage(devUrl).then(() => {
      if (win.isDestroyed()) return;
      setSplashStatus('Loading the interface…');
      void win.loadURL(devUrl);
    });
  } else {
    void win.loadURL(`${APP_ORIGIN}/index.html`);
  }
  return win;
}

/** Serves the built page from dist/ so `fetch`, ES modules and the CSP behave like a real origin. */
function registerAppProtocol(): void {
  const distDir = pageDir;
  protocol.handle(APP_SCHEME, async (request) => {
    const url = new URL(request.url);
    const wanted = decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname);
    let file = path.normalize(path.join(distDir, wanted));
    if (file !== distDir && !file.startsWith(distDir + path.sep)) return new Response('forbidden', { status: 403 });
    // Routes without a file extension fall back to the single page; a missing asset stays a 404.
    if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      if (path.extname(wanted)) return new Response('not found', { status: 404 });
      file = path.join(distDir, 'index.html');
    }
    const response = await net.fetch(pathToFileURL(file).toString());
    const headers = new Headers(response.headers);
    headers.set('Content-Security-Policy', APP_CSP);
    return new Response(response.body, { status: response.status, headers });
  });
}

function hardenWebContents(): void {
  session.defaultSession.setPermissionRequestHandler((_contents, permission, callback) => {
    callback(permission === 'clipboard-sanitized-write' || permission === 'clipboard-read');
  });
  app.on('web-contents-created', (_event, contents) => {
    // The engine's hidden search window is allowed to navigate: it has its own throwaway profile and nothing opens from it.
    if (isWebContents(contents)) return;
    contents.on('will-navigate', (event, url) => {
      if (isAppUrl(url, origins)) return;
      event.preventDefault();
      if (isSafeExternalUrl(url)) void shell.openExternal(url);
    });
    contents.setWindowOpenHandler(({ url }) => {
      if (isSafeExternalUrl(url)) void shell.openExternal(url);
      return { action: 'deny' };
    });
  });
}

function quit(): void {
  quitting = true;
  app.quit();
}

async function start(): Promise<void> {
  if (process.platform !== 'darwin') Menu.setApplicationMenu(null);
  // The npm install runs Electron's own binary, whose Dock icon is Electron's logo: show howlness's instead.
  else app.dock?.setIcon(iconPath());
  hardenWebContents();
  if (!devUrl) registerAppProtocol();

  trace('app ready');
  fs.mkdirSync(userData, { recursive: true });
  try {
    preferredView = viewStore.read();
  } catch (error) {
    dialog.showErrorBox('Could not read the startup interface preference', error instanceof Error ? error.message : String(error));
  }
  if (preferredView === 'desktop') splash = createSplash();
  const keys = new KeyStore(userData);
  const deepseekKeys = new KeyStore(userData, 'deepseek-key.bin');
  // Updates are the launcher's job; the shell only tells the page what it found and restarts through it.
  updates = new UpdateManager({
    launcher: layout === 'npm' ? launcherFromEnv(process.env) : null,
    onChange: (status) => mainWindow?.webContents.send('howlness:update-status', status),
  });
  let webEnv: Record<string, string> = {};
  try {
    webEnv = await webBridge.start();
  } catch (error) {
    // Searching then goes over plain HTTP, which works less often; nothing else depends on the bridge.
    console.error(`[howlness] the web bridge did not start: ${error instanceof Error ? error.message : error}`);
  }
  supervisor = new EngineSupervisor({
    launch: () => {
      if (!released && customNode) {
        const status = inspectNode(customNode);
        if (!status.found) throw new Error(`Node.js ${status.requirement} or newer is required. ${status.error ?? ''}`.trim());
      }
      return buildLaunch({
        packaged: released,
        root: repoRoot,
        engineDir: layout === 'installer' ? path.join(process.resourcesPath, 'engine') : path.join(appDir, 'engine'),
        dataDir: userData,
        homeDir: userHome,
        execPath: process.execPath,
        customNode,
        devEngine: process.env.HOWLNESS_DEV_ENGINE?.trim() || null,
        apiKey: keys.read(),
        deepseekKey: deepseekKeys.read(),
        env: { ...process.env, ...webEnv },
      });
    },
  });
  supervisor.on('ready', (info) => {
    trace('engine ready');
    engineSettled = true;
    mainWindow?.webContents.send('howlness:engine-ready', info);
    if (preferredView === 'browser') showPreferred();
    else revealMainWindow();
  });
  supervisor.on('failed', (message: string) => {
    engineSettled = true;
    mainWindow?.webContents.send('howlness:engine-failed', message);
    if (preferredView === 'browser') {
      showWindow();
      dialog.showErrorBox('The howlness engine failed to start', message);
    } else revealMainWindow();
  });

  registerIpc({
    supervisor,
    keys,
    deepseekKeys,
    window: () => mainWindow,
    origins,
    nodeStatus,
    setAttention: (attention) => {
      badge.set(attention);
      tray?.setAttention(attention);
    },
    zoom: applyZoom,
    showWindow,
    notificationsEnabled: !hiddenE2e,
    browserUrl: (info) => browserFrontend.url(info),
    browserControlPort: () => browserFrontend.controlPort(),
    updates,
    quit,
  });
  updates.start();

  // The engine is the slowest part of a start: spawn it before building the window and tray.
  supervisor.bootInBackground();
  mainWindow = createWindow();
  tray = createTray({
    iconPath: iconPath(),
    show: showPreferred,
    restartHarness: () => {
      if (preferredView === 'desktop') showWindow();
      supervisor.bootInBackground();
    },
    openDataFolder: () => {
      fs.mkdirSync(userData, { recursive: true });
      void shell.openPath(userData);
    },
    quit,
  });
  // macOS: clicking the Dock icon (or opening the app again from Finder) after the window was closed brings it back.
  // Registered only now, so the `activate` macOS sends at launch cannot create a second window before this one.
  app.on('activate', showPreferred);
}

/**
 * `electron <appDir> --check-boot`: boots the engine in a throwaway data folder and exits 0 when it becomes ready.
 * No window, no tray and no single-instance lock, so it can run while the app itself is open.
 */
async function runCheckBoot(): Promise<void> {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'howlness-check-boot-'));
  const result = await checkBoot(() => buildLaunch({
    packaged: released,
    root: repoRoot,
    engineDir: layout === 'installer' ? path.join(process.resourcesPath, 'engine') : path.join(appDir, 'engine'),
    dataDir,
    execPath: process.execPath,
    apiKey: null,
    env: { ...process.env },
  }));
  fs.rmSync(dataDir, { recursive: true, force: true });
  if (result.ok) console.log(result.message);
  else console.error(`check-boot failed: ${result.message}`);
  app.exit(result.ok ? 0 : 1);
}

if (checkBootRequested) {
  void app.whenReady().then(runCheckBoot);
} else if (!app.requestSingleInstanceLock()) {
  // Another howlness already owns this data folder: it shows its window, this one leaves.
  app.quit();
} else {
  app.on('second-instance', showPreferred);
  app.on('before-quit', () => {
    quitting = true;
  });
  app.on('will-quit', () => {
    browserFrontend.close();
    webBridge.stop();
    updates?.stop();
    supervisor?.stop();
  });
  // The tray keeps the app alive with no window.
  app.on('window-all-closed', () => undefined);
  process.on('exit', () => supervisor?.stop());
  // scripts/dev-electron.mjs asks for a page reload when the preload bundle was rebuilt, and for the window to show
  // when the desktop shortcut is clicked while the app is already running.
  process.on('message', (message) => {
    if (message === 'howlness:reload-window') mainWindow?.webContents.reloadIgnoringCache();
    else if (message === 'howlness:show-window' && (mainWindow || splash)) showPreferred();
  });
  void app.whenReady().then(async () => {
    await start();
    const readyFile = process.env.HOWLNESS_DEV_READY_FILE;
    if (!released && readyFile) fs.writeFileSync(readyFile, String(process.pid));
  });
}
