import os from 'node:os';
import path from 'node:path';

/** Everything the launcher owns lives under one folder in the user profile (never OneDrive, never the Desktop). */
export function homeDir(env = process.env) {
  if (env.HOWLNESS_HOME?.trim()) return path.resolve(env.HOWLNESS_HOME.trim());
  if (process.platform === 'win32') return path.join(env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'), 'howlness');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'howlness');
  return path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'howlness');
}

/** The npm package a payload edition is published as: the full app, or the one without the PI packages (Copilot CLI only). */
export const packageNameOf = (edition) => (edition === 'copilot' ? 'howlness-app-copilot' : 'howlness-app');

export function layoutOf(home, edition = 'full') {
  return {
    home,
    edition,
    packageName: packageNameOf(edition),
    launcher: path.join(home, 'launcher'),
    app: path.join(home, 'app'),
    runtime: path.join(home, 'runtime'),
    state: path.join(home, 'state.json'),
    logs: path.join(home, 'logs'),
    log: path.join(home, 'logs', 'launcher.log'),
  };
}

/** Folder of one installed payload version, and the package inside it (npm installs the payload as a dependency). */
export const versionDir = (layout, version) => path.join(layout.app, version);
export const payloadDir = (layout, version) => path.join(versionDir(layout, version), 'node_modules', layout.packageName);
export const runtimeDir = (layout, electronVersion) => path.join(layout.runtime, `electron-${electronVersion}`);

/** Where the app keeps sessions and settings (the Electron shell's userData); updates never touch it. */
export function userDataDir(env = process.env) {
  if (env.HOWLNESS_USER_DATA?.trim()) return path.resolve(env.HOWLNESS_USER_DATA.trim());
  if (process.platform === 'win32') return path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'com.howlness.app');
  // Electron's appData folder, which the shell puts com.howlness.app in (apps/desktop/electron/main.ts).
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support', 'com.howlness.app');
  return path.join(env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'com.howlness.app');
}

/**
 * The folder the app's entry goes in, for the current user (no admin rights needed): the Start menu on Windows,
 * ~/Applications on macOS, the XDG applications folder elsewhere. HOWLNESS_START_MENU overrides it on every platform.
 */
export function appEntryDir(env = process.env, platform = process.platform) {
  if (env.HOWLNESS_START_MENU?.trim()) return path.resolve(env.HOWLNESS_START_MENU.trim());
  if (platform === 'win32') return path.join(env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'Microsoft', 'Windows', 'Start Menu', 'Programs');
  if (platform === 'darwin') return path.join(os.homedir(), 'Applications');
  return path.join(env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share'), 'applications');
}
