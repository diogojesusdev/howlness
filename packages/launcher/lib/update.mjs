import { bootCheck } from './boot-check.mjs';
import { ensureElectron, installApp, prune, readPayloadManifest, rmDir } from './install.mjs';
import { latestVersion } from './registry.mjs';
import { readState, updateState } from './state.mjs';
import { compareVersions, isNewer } from './version.mjs';
import { versionDir } from './paths.mjs';

/**
 * Installs one payload version and proves it boots: the version folder, the Electron it pins, and the boot check.
 * Returns { ok, exe, appDir } or { ok: false, error }. A failed version is deleted again.
 */
export async function prepareVersion(ctx, version) {
  let appDir;
  try {
    appDir = await installApp(ctx, version);
    const manifest = readPayloadManifest(ctx.layout, version);
    const electron = manifest?.howlness?.electron;
    if (!electron) throw new Error(`${ctx.layout.packageName}@${version} does not name the Electron it needs`);
    const minLauncher = manifest.howlness.minLauncher;
    if (minLauncher && compareVersions(minLauncher, ctx.launcherVersion) > 0) {
      return { ok: false, needsLauncher: minLauncher, error: `howlness ${version} needs launcher ${minLauncher} or newer (this is ${ctx.launcherVersion}). Run: npx howlness@latest` };
    }
    const exe = await ensureElectron(ctx, electron);
    const check = await bootCheck(ctx, exe, appDir);
    if (!check.ok) {
      rmDir(versionDir(ctx.layout, version));
      return { ok: false, error: `howlness ${version} did not pass its boot check: ${check.message}` };
    }
    return { ok: true, exe, appDir };
  } catch (error) {
    if (!appDir) rmDir(versionDir(ctx.layout, version));
    return { ok: false, error: error instanceof Error ? error.message : String(error) };
  }
}

/**
 * Checks the registry and, when a newer version exists, downloads it and marks it `pending` (it starts at the next
 * launch or from the app's "Restart & apply"). Rate limited to once per checkIntervalMs unless forced.
 * Statuses: skipped, offline, current, held-back, needs-launcher, failed, pending.
 */
export async function update(ctx, { force = false } = {}) {
  const file = ctx.layout.state;
  const state = readState(file);
  if (!force && state.lastCheck && ctx.now() - state.lastCheck < ctx.checkIntervalMs) return { status: 'skipped' };

  const latest = await latestVersion(ctx, ctx.env.HOWLNESS_CHANNEL?.trim() || state.channel);
  if (!latest) {
    ctx.log.info('update check: the registry did not answer; staying on what is installed');
    return { status: 'offline' };
  }
  updateState(file, { lastCheck: ctx.now() });

  const known = [state.active, state.pending].filter(Boolean);
  if (known.some((version) => !isNewer(latest.version, version))) return { status: 'current', version: latest.version };
  if (state.heldBack === latest.version) {
    ctx.log.info(`update check: ${latest.version} is held back after a failure; waiting for a newer one`);
    return { status: 'held-back', version: latest.version };
  }

  ctx.log.info(`update: installing ${latest.version}`);
  const prepared = await prepareVersion(ctx, latest.version);
  if (!prepared.ok) {
    ctx.log.error(prepared.error);
    updateState(file, (current) => ({
      ...current,
      lastError: prepared.error,
      ...(prepared.needsLauncher ? { launcherOutdated: latest.version } : { heldBack: latest.version }),
    }));
    return { status: prepared.needsLauncher ? 'needs-launcher' : 'failed', version: latest.version, error: prepared.error };
  }

  const next = updateState(file, (current) => ({ ...current, pending: latest.version, lastError: null, launcherOutdated: null }));
  prune(ctx, [next.active, next.previous, next.pending]);
  ctx.log.info(`update: ${latest.version} is ready and starts at the next launch`);
  return { status: 'pending', version: latest.version };
}

/** First run: installs the newest version of the channel and makes it active. Throws a readable error. */
export async function installFirst(ctx) {
  const state = readState(ctx.layout.state);
  const channel = ctx.env.HOWLNESS_CHANNEL?.trim() || state.channel;
  const latest = await latestVersion(ctx, channel);
  if (!latest) throw new Error('Could not reach the npm registry to install howlness. Check the network (or proxy) and run it again.');
  ctx.log.info(`installing howlness ${latest.version}`);
  const prepared = await prepareVersion(ctx, latest.version);
  if (!prepared.ok) throw new Error(prepared.error);
  updateState(ctx.layout.state, (current) => ({ ...current, active: latest.version, previous: null, pending: null, failures: 0, lastCheck: ctx.now(), lastError: null }));
  return latest.version;
}

