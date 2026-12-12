import fs from 'node:fs';
import path from 'node:path';
import { outputTail, run } from './proc.mjs';
import { runNpm } from './npm.mjs';
import { payloadDir, runtimeDir, versionDir } from './paths.mjs';

const INSTALL_FLAGS = ['--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund', '--no-package-lock', '--loglevel=error'];

const rmDir = (dir) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });

export function readPayloadManifest(layout, version) {
  try {
    return JSON.parse(fs.readFileSync(path.join(payloadDir(layout, version), 'package.json'), 'utf8'));
  } catch {
    return null;
  }
}

export const isInstalled = (layout, version) => readPayloadManifest(layout, version)?.version === version;

/**
 * Installs `pkg` into `final` through a temporary folder and a rename, so a half install can never be mistaken for a
 * version. npm checks every tarball against the registry's integrity hash; scripts never run.
 */
async function installInto(ctx, final, spec, verify, afterInstall) {
  const temp = path.join(path.dirname(final), `.tmp-${path.basename(final)}-${process.pid}`);
  rmDir(temp);
  fs.mkdirSync(temp, { recursive: true });
  fs.writeFileSync(path.join(temp, 'package.json'), JSON.stringify({ name: 'howlness-install', private: true }));
  try {
    const result = await runNpm(ctx, ['install', spec, '--prefix', temp, ...INSTALL_FLAGS], { cwd: temp, timeoutMs: 10 * 60_000, inherit: ctx.interactive });
    if (result.code !== 0) throw new Error(`npm could not install ${spec}:\n${outputTail(result)}`);
    if (afterInstall) await afterInstall(temp);
    verify(temp);
    rmDir(final);
    fs.renameSync(temp, final);
  } catch (error) {
    rmDir(temp);
    throw error;
  }
}

/** Installs the edition's payload package at `version` into app/<version>/ (a no-op when it is already there). Returns the payload folder. */
export async function installApp(ctx, version) {
  const layout = ctx.layout;
  if (isInstalled(layout, version)) return payloadDir(layout, version);
  fs.mkdirSync(layout.app, { recursive: true });
  await installInto(ctx, versionDir(layout, version), `${layout.packageName}@${version}`, (temp) => {
    const manifest = JSON.parse(fs.readFileSync(path.join(temp, 'node_modules', layout.packageName, 'package.json'), 'utf8'));
    if (manifest.version !== version) throw new Error(`asked for ${layout.packageName}@${version} but npm installed ${manifest.version}`);
  });
  return payloadDir(layout, version);
}

/** The Electron binary inside an installed runtime folder, or null. */
export function electronExe(layout, electronVersion) {
  const base = path.join(runtimeDir(layout, electronVersion), 'node_modules', 'electron');
  try {
    const exe = path.join(base, 'dist', fs.readFileSync(path.join(base, 'path.txt'), 'utf8').trim());
    return fs.existsSync(exe) ? exe : null;
  } catch {
    return null;
  }
}

/**
 * Electron lives apart from the payload (~100 MB, changes rarely) and is installed once per version. Its own install
 * script is what downloads the binary; with --ignore-scripts npm skipped it, so the launcher runs it explicitly.
 * ELECTRON_MIRROR and the proxy variables apply to that download as usual.
 */
export async function ensureElectron(ctx, electronVersion) {
  const existing = electronExe(ctx.layout, electronVersion);
  if (existing) return existing;
  fs.mkdirSync(ctx.layout.runtime, { recursive: true });
  const final = runtimeDir(ctx.layout, electronVersion);
  await installInto(ctx, final, `electron@${electronVersion}`, (temp) => {
    const base = path.join(temp, 'node_modules', 'electron');
    const exe = path.join(base, 'dist', fs.readFileSync(path.join(base, 'path.txt'), 'utf8').trim());
    if (!fs.existsSync(exe)) throw new Error(`Electron ${electronVersion} installed without its binary`);
  }, async (temp) => {
    const base = path.join(temp, 'node_modules', 'electron');
    const result = await run(ctx.node, [path.join(base, 'install.js')], { cwd: base, env: ctx.env, timeoutMs: 15 * 60_000, inherit: ctx.interactive });
    if (result.code !== 0) throw new Error(`downloading Electron ${electronVersion} failed:\n${outputTail(result)}`);
  });
  const exe = electronExe(ctx.layout, electronVersion);
  if (!exe) throw new Error(`Electron ${electronVersion} is not usable after install`);
  return exe;
}

/** Deletes payload versions that are neither active, previous nor pending, and Electron runtimes nothing needs. */
export function prune(ctx, keep) {
  const layout = ctx.layout;
  const keepSet = new Set(keep.filter(Boolean));
  const neededElectron = new Set();
  for (const version of keepSet) {
    const electron = readPayloadManifest(layout, version)?.howlness?.electron;
    if (electron) neededElectron.add(`electron-${electron}`);
  }
  const sweep = (dir, wanted) => {
    let entries = [];
    try {
      entries = fs.readdirSync(dir);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (wanted(entry)) continue;
      try {
        rmDir(path.join(dir, entry));
        ctx.log.info(`removed ${path.join(dir, entry)}`);
      } catch {
        // in use by a running app: the next start tries again
      }
    }
  };
  sweep(layout.app, (entry) => keepSet.has(entry));
  sweep(layout.runtime, (entry) => neededElectron.has(entry));
}

export { rmDir };
