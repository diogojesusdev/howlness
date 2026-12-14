import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PACKAGE_ROOT, readLauncherVersion } from './context.mjs';
import { electronExe, isInstalled, prune, readPayloadManifest } from './install.mjs';
import { payloadDir } from './paths.mjs';
import { ensureWindowedNode } from './gui-node.mjs';
import { ensureShortcut } from './shortcut.mjs';
import { readState, updateState } from './state.mjs';
import { installFirst } from './update.mjs';
import { compareVersions } from './version.mjs';

/**
 * Keeps a copy of the launcher at <home>/launcher, the stable path the shortcut and the app use. An `npx howlness` run
 * from the npx cache refreshes that copy when it is newer, so `npx howlness@latest` is also how the launcher updates.
 */
export function selfInstall(ctx) {
  const target = ctx.layout.launcher;
  if (path.resolve(PACKAGE_ROOT) === path.resolve(target)) return;
  const installed = readLauncherVersion(target);
  if (fs.existsSync(path.join(target, 'bin', 'howlness.mjs')) && compareVersions(ctx.launcherVersion, installed) <= 0) return;
  fs.rmSync(target, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  fs.mkdirSync(target, { recursive: true });
  for (const entry of ['bin', 'lib', 'package.json']) {
    fs.cpSync(path.join(PACKAGE_ROOT, entry), path.join(target, entry), { recursive: true });
  }
  ctx.log.info(`launcher ${ctx.launcherVersion} copied to ${target}`);
}

/** True on first run, or when the active version's folder has been deleted. */
function missingActive(ctx, state) {
  return !state.active || !isInstalled(ctx.layout, state.active);
}

/** Waits until a process is gone (the running app, when it restarts itself to apply an update). Gives up after `timeoutMs`. */
export async function waitForExit(pid, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if (error.code !== 'EPERM') return true;
    }
    if (Date.now() > deadline) return false;
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
}

/** Switches to the pending version (it was downloaded and boot-checked in the background). */
export function applyPending(ctx) {
  const state = readState(ctx.layout.state);
  if (!state.pending) return state;
  if (!isInstalled(ctx.layout, state.pending)) return updateState(ctx.layout.state, { pending: null });
  ctx.log.info(`applying ${state.pending} (was ${state.active})`);
  return updateState(ctx.layout.state, { previous: state.active, active: state.pending, pending: null, failures: 0 });
}

function appEnv(ctx) {
  const env = { ...ctx.env };
  delete env.ELECTRON_RUN_AS_NODE;
  env.HOWLNESS_HOME = ctx.layout.home;
  env.HOWLNESS_LAUNCHER = ctx.launcherBin;
  env.HOWLNESS_NODE_PATH = ctx.node;
  return env;
}

/** Starts the app and watches it for `watchMs`. Resolves { exited, code } if it ended inside that window, else { exited: false }. */
function launch(ctx, exe, appDir) {
  return new Promise((resolve) => {
    const child = spawn(exe, [appDir], { cwd: appDir, env: appEnv(ctx), detached: true, stdio: 'ignore', windowsHide: true });
    let done = false;
    const settle = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(result);
    };
    const timer = setTimeout(() => {
      child.unref();
      settle({ exited: false });
    }, ctx.watchMs);
    child.on('error', (error) => settle({ exited: true, code: null, error: error.message }));
    child.on('exit', (code) => settle({ exited: true, code }));
  });
}

/** `howlness update --background`, detached, so it never delays the window. */
export function startBackgroundUpdate(ctx) {
  try {
    const child = spawn(ensureWindowedNode(ctx) ?? ctx.node, [ctx.launcherBin, 'update', '--background'], { cwd: ctx.layout.home, env: { ...ctx.env }, detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => undefined);
    child.unref();
  } catch (error) {
    ctx.log.warn(`could not start the background update: ${error.message}`);
  }
}

/**
 * The default command. First run installs, then every run: applies a pending update, starts a background check, starts the
 * app. A freshly applied version that exits non-zero within the watch window twice in a row is rolled back to `previous`
 * and held back until a newer version is published.
 */
export async function start(ctx, { backgroundUpdate = ctx.env.HOWLNESS_NO_BACKGROUND_UPDATE !== '1' } = {}) {
  fs.mkdirSync(ctx.layout.home, { recursive: true });
  selfInstall(ctx);
  updateState(ctx.layout.state, { nodePath: ctx.node });

  let state = readState(ctx.layout.state);
  if (missingActive(ctx, state)) {
    ctx.log.info('first run (or the installed version is gone): installing');
    await installFirst(ctx);
    state = readState(ctx.layout.state);
  } else {
    state = applyPending(ctx);
  }

  if (backgroundUpdate) startBackgroundUpdate(ctx);

  let attempts = 0;
  for (;;) {
    state = readState(ctx.layout.state);
    const version = state.active;
    const manifest = readPayloadManifest(ctx.layout, version);
    const exe = manifest?.howlness?.electron ? electronExe(ctx.layout, manifest.howlness.electron) : null;
    if (!exe) throw new Error(`howlness ${version} is installed without its Electron runtime. Run: howlness update --force`);
    const appDir = payloadDir(ctx.layout, version);
    // The app entry's icon: the .ico for the Windows shortcut, the PNG for howlness.app (as .icns) and a Linux desktop entry.
    const iconName = process.platform === 'win32' ? 'icon.ico' : 'icon.png';
    const icon = path.join(appDir, 'build', iconName);
    if (fs.existsSync(icon)) fs.copyFileSync(icon, path.join(ctx.layout.launcher, iconName));
    await ensureShortcut(ctx);

    ctx.log.info(`starting howlness ${version}`);
    const result = await launch(ctx, exe, appDir);
    if (!result.exited || result.code === 0) {
      updateState(ctx.layout.state, { failures: 0 });
      prune(ctx, [state.active, state.previous, state.pending]);
      return { started: version, rolledBack: false };
    }

    attempts += 1;
    const failures = readState(ctx.layout.state).failures + 1;
    ctx.log.error(`howlness ${version} exited with ${result.error ?? `code ${result.code}`} within ${ctx.watchMs / 1000}s (failure ${failures})`);
    const previous = state.previous && isInstalled(ctx.layout, state.previous) ? state.previous : null;
    if (failures >= 2 && previous) {
      const note = `howlness ${version} failed to start twice; went back to ${previous} and will not retry ${version}`;
      ctx.log.error(note);
      updateState(ctx.layout.state, { active: previous, previous: null, failures: 0, heldBack: version, lastError: note });
      // Start the old version once; its own failure is reported, not rolled back further.
      const old = readState(ctx.layout.state);
      const oldManifest = readPayloadManifest(ctx.layout, old.active);
      const oldExe = oldManifest?.howlness?.electron ? electronExe(ctx.layout, oldManifest.howlness.electron) : null;
      if (!oldExe) throw new Error(note);
      await launch(ctx, oldExe, payloadDir(ctx.layout, old.active));
      return { started: old.active, rolledBack: true, failed: version };
    }
    updateState(ctx.layout.state, { failures });
    if (attempts >= 2 || !previous) {
      throw new Error(`howlness ${version} exited right after starting (${result.error ?? `code ${result.code}`}). See ${ctx.layout.log}`);
    }
  }
}

/** Swaps back to the previous version by hand. */
export function rollback(ctx) {
  const state = readState(ctx.layout.state);
  if (!state.previous || !isInstalled(ctx.layout, state.previous)) throw new Error('There is no previous version to go back to.');
  ctx.log.info(`rollback: ${state.active} -> ${state.previous}`);
  updateState(ctx.layout.state, { active: state.previous, previous: null, pending: null, heldBack: state.active, failures: 0 });
  return state.previous;
}
