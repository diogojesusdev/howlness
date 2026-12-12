import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { homeDir, layoutOf } from './paths.mjs';
import { createLogger } from './log.mjs';
import { readState } from './state.mjs';

/** The folder of this launcher package (bin/, lib/, package.json). */
export const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

export function readLauncherVersion(root = PACKAGE_ROOT) {
  try {
    return JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).version;
  } catch {
    return '0.0.0';
  }
}

/**
 * Everything the other modules need, in one object so tests can build one against a temporary home:
 * the folders, the node to run npm with, the registry override, a logger, and the path of the launcher to hand to the app.
 */
export function createContext({ env = process.env, interactive = false, echo = interactive, out } = {}) {
  const state = readState(layoutOf(homeDir(env)).state);
  const layout = layoutOf(homeDir(env), state.edition === 'copilot' ? 'copilot' : 'full');
  const recorded = state.nodePath && fs.existsSync(state.nodePath) ? state.nodePath : null;
  return {
    env,
    layout,
    interactive,
    // The node recorded on first run (the user's own), so npm and the background updater keep working from a shortcut.
    node: recorded ?? process.execPath,
    registry: env.HOWLNESS_REGISTRY?.trim() || null,
    log: createLogger(layout.log, { echo, ...(out ? { out } : {}) }),
    launcherVersion: readLauncherVersion(),
    launcherBin: path.join(layout.launcher, 'bin', 'howlness.mjs'),
    bootCheckTimeoutMs: Number(env.HOWLNESS_BOOT_CHECK_MS) || 90_000,
    watchMs: env.HOWLNESS_WATCH_MS === undefined ? 20_000 : Number(env.HOWLNESS_WATCH_MS),
    checkIntervalMs: env.HOWLNESS_CHECK_INTERVAL_MS === undefined ? 6 * 60 * 60_000 : Number(env.HOWLNESS_CHECK_INTERVAL_MS),
    now: () => Date.now(),
  };
}
