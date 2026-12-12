import fs from 'node:fs';
import path from 'node:path';
import { runNpm } from './npm-run.mjs';

/**
 * Direct dependencies of the root and the workspaces whose installed copy is missing, or is not the version
 * package-lock.json pins. A landing can change the lock without anyone running `npm install` in this checkout;
 * the dev window then starts against the old tree and Vite cannot resolve the new imports.
 *
 * Only direct dependencies are compared (a new or upgraded package always changes one), which keeps this to a few
 * dozen small reads. Optional dependencies are skipped: npm leaves out the ones for other platforms.
 */
export function staleDependencies(root) {
  const lockFile = path.join(root, 'package-lock.json');
  if (!fs.existsSync(lockFile)) return [];
  const packages = JSON.parse(fs.readFileSync(lockFile, 'utf8')).packages ?? {};
  const stale = [];
  for (const [workspace, manifest] of Object.entries(packages)) {
    if (workspace.includes('node_modules')) continue;
    const names = Object.keys({ ...manifest.dependencies, ...manifest.devDependencies });
    for (const name of names) {
      // npm puts a workspace's dependency in its own node_modules only when the hoisted copy does not fit.
      const nested = workspace ? `${workspace}/node_modules/${name}` : null;
      const key = nested && packages[nested] ? nested : `node_modules/${name}`;
      const locked = packages[key];
      if (!locked || locked.link || locked.optional) continue;
      const installed = readVersion(path.join(root, key, 'package.json'));
      if (installed !== locked.version) stale.push({ name, where: key, locked: locked.version, installed });
    }
  }
  return stale;
}

function readVersion(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8')).version ?? null;
  } catch {
    return null;
  }
}

/** True when node_modules is a link to another checkout's (a worktree made without --install). */
export function linkedNodeModules(root) {
  try {
    return fs.lstatSync(path.join(root, 'node_modules')).isSymbolicLink();
  } catch {
    return false;
  }
}

/**
 * Brings node_modules in line with package-lock.json before a dev launch, with `npm install` (which only adds and
 * replaces what changed, unlike `npm ci`, so worktrees linked to this node_modules keep working meanwhile).
 * Never throws: a failed install is reported and the launch goes on, as it would have without this check.
 */
export function ensureDependencies(root, { stdio = 'inherit', say = console.log } = {}) {
  const stale = staleDependencies(root);
  if (stale.length === 0) return;
  const names = stale.map((item) => `${item.name} ${item.installed ?? 'missing'} -> ${item.locked}`).join(', ');
  if (linkedNodeModules(root)) {
    say(`howlness: node_modules does not match package-lock.json (${names}). It is linked from another checkout: run npm install there.`);
    return;
  }
  say(`howlness: node_modules does not match package-lock.json (${names}); running npm install…`);
  try {
    runNpm(['install', '--no-audit', '--no-fund'], { cwd: root, stdio });
  } catch (error) {
    say(`howlness: npm install failed (${error instanceof Error ? error.message.split('\n')[0] : error}); starting anyway.`);
  }
}
