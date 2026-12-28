import path from 'node:path';
import type { DesktopAttention, NotificationRef } from '@howlness/protocol';
import { DEEPSEEK_KEY_REFUSED_ENV, KEY_REFUSED_ENV, checkDeepSeekKey, checkOpenRouterKey } from '../src/lib/keyShape.js';

/**
 * Pure helpers of the desktop shell: nothing here imports `electron`, so vitest
 * can exercise them without launching a window.
 */

export const NODE_REQUIREMENT = '22.19.0';
export const READY_PREFIX = 'HOWLNESS_READY ';
export const APP_SCHEME = 'app';
export const APP_ORIGIN = 'app://howlness';

/**
 * The page policy, sent as a header by the app:// protocol. `frame-src`
 * lets an HTML artifact load from the engine's signed preview URL into its sandboxed iframe.
 */
export const APP_CSP = "default-src 'self'; img-src 'self' data: blob: http://127.0.0.1:*; style-src 'self' 'unsafe-inline'; "
  + "script-src 'self'; connect-src 'self' http://127.0.0.1:* ws://127.0.0.1:*; frame-src http://127.0.0.1:*";

export interface EngineInfo {
  port: number;
  token: string;
  dataDir: string;
  version: string;
  node: string;
}

export interface NodeStatus {
  found: boolean;
  path: string | null;
  version: string | null;
  requirement: string;
  error: string | null;
}

export type Version = [number, number, number];

export function parseVersion(text: string): Version | null {
  const match = /v?(\d+)\.(\d+)(?:\.(\d+))?/.exec(String(text).trim());
  if (!match) return null;
  return [Number(match[1]), Number(match[2]), Number(match[3] ?? 0)];
}

export function atLeast(version: Version, minimum: Version): boolean {
  for (let index = 0; index < 3; index += 1) {
    if (version[index]! > minimum[index]!) return true;
    if (version[index]! < minimum[index]!) return false;
  }
  return true;
}

/**
 * The engine prints `HOWLNESS_READY {json}` once it listens. Returns null for any
 * other line, and throws for a READY line whose payload is not usable.
 */
export function parseReadyLine(line: string): EngineInfo | null {
  if (!line.startsWith(READY_PREFIX)) return null;
  let parsed: Partial<EngineInfo>;
  try {
    parsed = JSON.parse(line.slice(READY_PREFIX.length)) as Partial<EngineInfo>;
  } catch (error) {
    throw new Error(`bad READY line: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (typeof parsed.port !== 'number' || typeof parsed.token !== 'string') throw new Error('bad READY line: missing port or token');
  return {
    port: parsed.port,
    token: parsed.token,
    dataDir: String(parsed.dataDir ?? ''),
    version: String(parsed.version ?? ''),
    node: String(parsed.node ?? ''),
  };
}

/**
 * The session a notification's click should open. The page is the only source of it, so
 * anything but two non-empty ids is dropped and the click falls back to showing the window.
 */
export function parseNotificationRef(value: unknown): NotificationRef | null {
  if (!value || typeof value !== 'object') return null;
  const { scopeId, sessionId } = value as { scopeId?: unknown; sessionId?: unknown };
  if (typeof scopeId !== 'string' || typeof sessionId !== 'string') return null;
  const target = { scopeId: scopeId.trim(), sessionId: sessionId.trim() };
  return target.scopeId && target.sessionId ? target : null;
}

export function trayLabel(waiting: number, running: number, unread = 0): string {
  const parts = [
    waiting > 0 ? `${waiting} waiting` : '',
    running > 0 ? `${running} running` : '',
    unread > 0 ? `${unread} unread` : '',
  ].filter(Boolean);
  return parts.length ? `howlness — ${parts.join(', ')}` : 'howlness';
}

/** The page is the only source of the attention numbers: anything that is not three counts is dropped. */
export function parseAttention(value: unknown): DesktopAttention | null {
  if (!value || typeof value !== 'object') return null;
  const { running, waiting, unread } = value as Record<string, unknown>;
  const count = (item: unknown): number | null => (typeof item === 'number' && Number.isFinite(item) ? Math.min(9999, Math.max(0, Math.trunc(item))) : null);
  const parsed = { running: count(running), waiting: count(waiting), unread: count(unread) };
  return parsed.running === null || parsed.waiting === null || parsed.unread === null
    ? null
    : { running: parsed.running, waiting: parsed.waiting, unread: parsed.unread };
}

/**
 * The tray image's size in points, or null to use the icon as it is (Windows picks the right size out of the .ico).
 * The 512 px PNG would otherwise fill the macOS menu bar, which is 22 points tall and wants an 18-point image.
 */
export function trayIconSize(platform: string): number | null {
  if (platform === 'win32') return null;
  return platform === 'darwin' ? 18 : 16;
}

/** Only web links and mail leave the app; anything else (file:, javascript:, custom schemes) is refused. */
export function isSafeExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

/**
 * `scheme://host[:port]` of a URL. Not `URL.origin`: Node reports "null" for a custom
 * scheme such as app://, while Chromium (which produces the frame URLs we compare) does not.
 */
export function originOf(url: string): string | null {
  try {
    const parsed = new URL(url);
    return parsed.host ? `${parsed.protocol}//${parsed.host}` : null;
  } catch {
    return null;
  }
}

/** True when `url` belongs to the page origin(s) this window is allowed to show. */
export function isAppUrl(url: string, origins: string[]): boolean {
  const origin = originOf(url);
  return origin !== null && origins.includes(origin);
}

export const ZOOM_STEP = 0.5;
export const ZOOM_MIN = -3;
export const ZOOM_MAX = 5;

/** The zoom level (Chromium's log scale) after a hotkey or Ctrl+wheel step. */
export function nextZoomLevel(current: number, action: 'in' | 'out' | 'reset'): number {
  if (action === 'reset') return 0;
  const next = current + (action === 'in' ? ZOOM_STEP : -ZOOM_STEP);
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(next * 100) / 100));
}

/** Maps a keydown to a zoom action, or null when it is not a zoom hotkey. */
export function zoomActionForKey(input: { key: string; control: boolean; meta: boolean; alt: boolean }): 'in' | 'out' | 'reset' | null {
  if (!(input.control || input.meta) || input.alt) return null;
  if (input.key === '+' || input.key === '=') return 'in';
  if (input.key === '-' || input.key === '_') return 'out';
  if (input.key === '0') return 'reset';
  return null;
}

/**
 * Where the shell runs from. `installer`: the NSIS build (resources next to the exe). `npm`: the `howlness-app`
 * payload started by the launcher with `electron <appDir>` (engine bundle in `<appDir>/engine`, nothing packaged).
 * `dev`: a checkout (TypeScript sources through tsx, devtools on). Installer and npm both run the bundled engine.
 */
export type Layout = 'installer' | 'npm' | 'dev';

export function parseLayout(value: string | undefined | null): Layout | null {
  const text = value?.trim().toLowerCase();
  return text === 'installer' || text === 'npm' || text === 'dev' ? text : null;
}

export interface LayoutInput {
  packaged: boolean;
  /** `<appDir>/engine/main.mjs` exists, which only the npm payload has. */
  hasBundledEngine: boolean;
  /** HOWLNESS_LAYOUT: forces one layout (tests only). */
  forced?: string | null;
}

export function detectLayout(input: LayoutInput): Layout {
  const forced = parseLayout(input.forced);
  if (forced) return forced;
  if (input.packaged) return 'installer';
  return input.hasBundledEngine ? 'npm' : 'dev';
}

/** `howlness.edition` of a payload's package.json: `copilot` for the Copilot-only install, null for the full one. */
export function parseEdition(packageJson: string | null): 'copilot' | null {
  try {
    const parsed = JSON.parse(packageJson ?? '') as { howlness?: { edition?: unknown } };
    return parsed.howlness?.edition === 'copilot' ? 'copilot' : null;
  } catch {
    return null;
  }
}

/** The command a taskbar pin made from the window runs in the npm layout: the launcher, which applies updates first. */
export function npmRelaunchCommand(node: string | null | undefined, launcher: string | null | undefined): string | null {
  if (!node || !launcher) return null;
  return `"${node}" "${launcher}"`;
}

export interface LaunchSpec {
  command: string;
  args: string[];
  cwd: string;
  env: NodeJS.ProcessEnv;
}

export interface LaunchInput {
  /** Packaged build: the bundled engine; otherwise the TypeScript sources in the checkout. */
  packaged: boolean;
  /** Repository root (dev). */
  root: string;
  /** `resources/engine` of the installed app (packaged). */
  engineDir: string;
  dataDir: string;
  /** `~/.howlness`, the home of what the user adds (agents, skills, MCP servers, agentic hooks). Unset: the engine keeps it inside `dataDir`. */
  homeDir?: string | null;
  /** Path of the running Electron binary: it doubles as Node through ELECTRON_RUN_AS_NODE. */
  execPath: string;
  /** Developer override (HOWLNESS_NODE): run the engine on this Node instead of Electron's. */
  customNode?: string | null;
  /** Dev launcher: a bundle of the engine sources (rebuilt on change) that starts faster than running them through tsx. */
  devEngine?: string | null;
  apiKey: string | null;
  /** The stored DeepSeek key; omitted by callers that have none (the engine then uses its own environment). */
  deepseekKey?: string | null;
  /** The shell's own environment, so the engine keeps PATH/APPDATA and developer switches such as HOWLNESS_FAKE_MODEL. */
  env?: NodeJS.ProcessEnv;
}

/**
 * How the engine process is started. The engine always runs on a Node: Electron's
 * own (the binary with ELECTRON_RUN_AS_NODE=1) unless a developer pins another.
 */
export function buildLaunch(input: LaunchInput): LaunchSpec {
  const env: NodeJS.ProcessEnv = {
    ...input.env,
    HOWLNESS_PORT: '0',
    HOWLNESS_DATA_DIR: input.dataDir,
    HOWLNESS_HOST: '127.0.0.1',
  };
  // A stored key that cannot be an OpenRouter key is never handed over as one (the engine would send it): the shell
  // keeps the file so the user can replace it, and describes it instead, so Settings says what is wrong at launch.
  const stored = input.apiKey?.trim() ?? '';
  if (stored) {
    const shape = checkOpenRouterKey(stored);
    if (shape.ok) env.OPENROUTER_API_KEY = shape.key;
    else env[KEY_REFUSED_ENV] = JSON.stringify({ foreign: shape.foreign });
  }
  // The same for the DeepSeek key: a value that cannot be one is described, never handed over as `DEEPSEEK_API_KEY`.
  const deepStored = input.deepseekKey?.trim() ?? '';
  if (deepStored) {
    const shape = checkDeepSeekKey(deepStored);
    if (shape.ok) env.DEEPSEEK_API_KEY = shape.key;
    else env[DEEPSEEK_KEY_REFUSED_ENV] = JSON.stringify({ foreign: shape.foreign });
  }
  if (input.homeDir) env.HOWLNESS_HOME = input.homeDir;

  const useCustom = !input.packaged && !!input.customNode;
  const command = useCustom ? input.customNode! : input.execPath;
  if (useCustom) delete env.ELECTRON_RUN_AS_NODE;
  else env.ELECTRON_RUN_AS_NODE = '1';

  if (input.packaged) {
    return { command, args: [path.join(input.engineDir, 'main.mjs')], cwd: input.engineDir, env };
  }
  if (input.devEngine) {
    return { command, args: [input.devEngine], cwd: input.root, env };
  }
  return {
    command,
    args: [path.join(input.root, 'node_modules', 'tsx', 'dist', 'cli.mjs'), path.join(input.root, 'apps', 'engine', 'src', 'main.ts')],
    cwd: input.root,
    env,
  };
}

/**
 * Windows groups taskbar buttons and pins by AppUserModelID. The installed app uses electron-builder's `appId`
 * (its NSIS shortcuts carry it); the dev window gets its own ID, which `scripts/create-shortcut.ps1` stamps on the
 * dev shortcuts, so a dev pin and an installed pin never collect each other's windows.
 */
export const APP_USER_MODEL_ID = 'com.howlness.app';
export const DEV_APP_USER_MODEL_ID = 'com.howlness.app.dev';

export function appUserModelId(packaged: boolean): string {
  return packaged ? APP_USER_MODEL_ID : DEV_APP_USER_MODEL_ID;
}

export interface AppDetailsInput {
  packaged: boolean;
  execPath: string;
  launcherNode: string | null;
  iconPath: string;
  /** The detached dev launcher (`scripts/dev-launch.mjs` in the checkout) when it exists, null otherwise. */
  devLauncher: string | null;
  fakeModel: boolean;
  /** npm layout: the launcher command to relaunch with (see npmRelaunchCommand); null when unknown. */
  npmRelaunch?: string | null;
  npm?: boolean;
}

export interface AppDetails {
  appId: string;
  appIconPath: string;
  appIconIndex: number;
  relaunchCommand?: string;
  relaunchDisplayName?: string;
}

/**
 * Per-window taskbar properties. With an explicit AppUserModelID and no shortcut carrying it, Windows draws the
 * button with the process exe's icon (electron.exe in development); the relaunch icon fixes that, and the relaunch
 * command is what a pin made from the running window starts. Electron uses the command only with a display name.
 */
export function appDetails(input: AppDetailsInput): AppDetails {
  if (input.npm) {
    const base = { appId: APP_USER_MODEL_ID, appIconPath: input.iconPath, appIconIndex: 0 };
    return input.npmRelaunch ? { ...base, relaunchCommand: input.npmRelaunch, relaunchDisplayName: 'howlness' } : base;
  }
  const base = { appId: appUserModelId(input.packaged), appIconPath: input.iconPath, appIconIndex: 0 };
  if (input.packaged) return { ...base, relaunchCommand: `"${input.execPath}"`, relaunchDisplayName: 'howlness' };
  if (!input.devLauncher || !input.launcherNode) return base;
  // Match the desktop shortcuts: start the detached dev loop, without a console that stays open.
  return {
    ...base,
    relaunchCommand: `"${input.launcherNode}" "${input.devLauncher}"${input.fakeModel ? ' --fake' : ''}`,
    relaunchDisplayName: input.fakeModel ? 'howlness (dev, mock)' : 'howlness (dev)',
  };
}

/**
 * The app's top bar is the desktop window's title bar: the native caption buttons and the bar share this height, in
 * DIPs (the top bar is `--titlebar-h` in src/lib/theme/tokens.css; a test keeps the two in step).
 */
export const TITLEBAR_HEIGHT = 32;
/** The top bar's colours, from src/lib/theme/tokens.css (`--bg`, `--text`). There is one theme (dark); the OS draws the
 *  caption buttons over the bar, so Electron is given the colours rather than CSS styling them. */
export const TITLEBAR_BG = '#17140f';
export const TITLEBAR_FG = '#e3d9cc';

export interface WindowChrome {
  titleBarStyle?: 'default' | 'hidden' | 'hiddenInset';
  titleBarOverlay?: { color: string; symbolColor: string; height: number };
  trafficLightPosition?: { x: number; y: number };
}

/**
 * How the main window is framed on each platform. The OS title bar is hidden so the app's own top bar is the top of the
 * window: on Windows and Linux the native minimize/maximize/close buttons are kept, drawn by the OS over the right end
 * of that bar (Window Controls Overlay: no HTML buttons, so Snap Layouts, drag-to-edge snap, Win+arrow, double-click
 * maximize/restore and the system menu stay native). macOS keeps its native traffic lights (hiddenInset), and anything
 * else keeps the framed window it always had.
 */
export function windowChrome(platform: string): WindowChrome {
  // The buttons are 12 DIPs tall: centred in the bar. The page keeps its left end clear for them (overrides.css).
  if (platform === 'darwin') return { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 12, y: (TITLEBAR_HEIGHT - 12) / 2 } };
  if (platform === 'win32' || platform === 'linux') {
    return {
      titleBarStyle: 'hidden',
      titleBarOverlay: { color: TITLEBAR_BG, symbolColor: TITLEBAR_FG, height: TITLEBAR_HEIGHT },
    };
  }
  return {};
}
