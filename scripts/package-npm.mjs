/**
 * Builds the `howlness-app` payload that the howlness launcher installs and updates (docs/DISTRIBUTION.md).
 *
 *   node scripts/package-npm.mjs --version 0.1.7 [--out dist/npm] [--edition copilot]   build the package folder
 *   node scripts/package-npm.mjs --smoke dist/npm [--engine-only]   install it like a user would and boot it
 *
 * `--edition copilot` builds `howlness-app-copilot`: the same app without the PI packages (no OpenRouter backend).
 *                                                                   (--engine-only: no Electron window process, for
 *                                                                   machines where Chromium cannot start, e.g. sandboxes)
 *
 * The output holds only built files: the bundled engine, the page, the Electron shell, the icons and a package.json
 * with the production dependencies and an npm-shrinkwrap.json, so users get exactly the tree that was tested.
 * Electron is not a dependency: the launcher installs the version named in package.json `howlness.electron`.
 */
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { engineBuildOptions } from './lib/engine-build.mjs';
import { shellBuildOptions } from './lib/electron-build.mjs';
import { runNpm } from './lib/npm-run.mjs';
import {
  buildPackageJson,
  directorySize,
  formatSize,
  installScriptPackages,
  isVersion,
  payloadDependencies,
  payloadProblems,
  EDITIONS,
} from './lib/npm-payload.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const desktop = path.join(root, 'apps', 'desktop');

/**
 * Install scripts we have read and accept in the production tree. They never run: the launcher installs with
 * --ignore-scripts, and the smoke test checks the engine still boots without them.
 */
// protobufjs (a dependency of PI): its postinstall only prints a version-scheme warning to stderr.
// node-pty (the Terminal tab): `install` only checks for or compiles the native module and `postinstall` tidies a
// source build; the package ships prebuilt binaries for Windows and macOS, which load without either.
export const REVIEWED_INSTALL_SCRIPTS = ['protobufjs', 'node-pty'];

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

function argValue(name) {
  const index = process.argv.indexOf(name);
  return index === -1 ? null : (process.argv[index + 1] ?? null);
}

function copyDir(from, to) {
  fs.cpSync(from, to, { recursive: true, filter: (source) => !source.endsWith('.map') });
}

async function buildPayload(version, out, edition) {
  const electron = readJson(path.join(desktop, 'package.json')).devDependencies?.electron;
  const dependencies = payloadDependencies(readJson(path.join(root, 'apps', 'engine', 'package.json')).dependencies ?? {}, edition);

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });

  console.log('1/5 engine bundle');
  await build(engineBuildOptions(root, path.join(out, 'engine', 'main.mjs')));

  console.log('2/5 page');
  runNpm(['run', 'build', '-w', '@howlness/desktop'], { cwd: root });
  copyDir(path.join(desktop, 'dist'), path.join(out, 'dist'));

  console.log('3/5 shell');
  await build({ ...shellBuildOptions(root), outdir: path.join(out, 'dist-electron') });

  console.log('4/5 icons and package.json');
  fs.mkdirSync(path.join(out, 'build'), { recursive: true });
  for (const name of ['icon.ico', 'icon.png']) fs.copyFileSync(path.join(desktop, 'build', name), path.join(out, 'build', name));
  fs.writeFileSync(path.join(out, 'package.json'), `${JSON.stringify(buildPackageJson({ version, electron, dependencies, edition }), null, 2)}\n`);

  console.log('5/5 npm-shrinkwrap.json');
  // Resolve the tree once, here, so every user installs exactly it. No node_modules is created.
  runNpm(['install', '--package-lock-only', '--ignore-scripts', '--omit=dev', '--no-audit', '--no-fund'], { cwd: out });
  fs.renameSync(path.join(out, 'package-lock.json'), path.join(out, 'npm-shrinkwrap.json'));

  const problems = payloadProblems(out, edition);
  if (problems.length > 0) throw new Error(`the payload is not what it should be:\n  ${problems.join('\n  ')}`);
  console.log(`payload ${edition === 'copilot' ? 'howlness-app-copilot' : 'howlness-app'} ${version} written to ${out} (${formatSize(directorySize(out))} before dependencies)`);
}

/** The runtime used to boot the payload: Electron itself when it is installed here, else a Node able to run the engine. */
function resolveRuntime() {
  // A pinned Node wins: it is how the test suite picks the Node that satisfies PI.
  if (process.env.HOWLNESS_NODE?.trim()) return { kind: 'node', command: process.env.HOWLNESS_NODE.trim() };
  try {
    const electron = createRequire(path.join(root, 'package.json'))('electron');
    if (typeof electron === 'string' && fs.existsSync(electron)) return { kind: 'electron', command: electron };
  } catch {
    // Electron's binary is not downloaded in this checkout
  }
  return { kind: 'node', command: process.env.HOWLNESS_NODE?.trim() || process.execPath };
}

/** Runs a command, resolving with its exit code and the lines it printed. */
function runUntil(command, args, { env, cwd, readyLine, timeoutMs }) {
  return new Promise((resolve) => {
    const child = spawn(command, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    const lines = [];
    let done = false;
    const finish = (result) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      if (child.exitCode === null) {
        if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
        else child.kill('SIGKILL');
      }
      resolve({ ...result, output: lines.join('\n') });
    };
    const timer = setTimeout(() => finish({ ok: false, reason: `timed out after ${timeoutMs / 1000}s` }), timeoutMs);
    const onData = (chunk) => {
      for (const line of String(chunk).split(/\r?\n/)) {
        if (!line) continue;
        lines.push(line);
        if (readyLine && line.startsWith(readyLine)) finish({ ok: true });
      }
    };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('error', (error) => finish({ ok: false, reason: error.message }));
    child.on('exit', (code) => finish(code === 0 && !readyLine ? { ok: true } : { ok: false, reason: `exited with code ${code}` }));
  });
}

async function smoke(payloadDir) {
  const edition = readJson(path.join(payloadDir, 'package.json')).howlness?.edition === 'copilot' ? 'copilot' : 'full';
  const problems = payloadProblems(payloadDir, edition);
  if (problems.length > 0) throw new Error(`the payload is not what it should be:\n  ${problems.join('\n  ')}`);

  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'howlness-smoke-'));
  try {
    const app = path.join(work, 'app');
    fs.cpSync(payloadDir, app, { recursive: true });
    console.log(`installing into ${app} (as the launcher does)`);
    runNpm(['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund'], { cwd: app });

    const scripts = installScriptPackages(path.join(app, 'node_modules'), REVIEWED_INSTALL_SCRIPTS);
    if (scripts.length > 0) {
      throw new Error(`packages with install scripts: ${scripts.map((item) => `${item.name} (${item.hooks.join(', ')})`).join(', ')}`);
    }
    console.log(`installed: ${formatSize(directorySize(path.join(app, 'node_modules')))} of dependencies, ${formatSize(directorySize(app) - directorySize(path.join(app, 'node_modules')))} of howlness`);

    // The point of the Copilot-only edition: nothing of PI is on disk, and the engine still starts.
    if (edition === 'copilot' && fs.existsSync(path.join(app, 'node_modules', '@earendil-works'))) {
      throw new Error('the Copilot-only edition installed the PI packages');
    }

    const runtime = resolveRuntime();
    const dataDir = path.join(work, 'data');
    fs.mkdirSync(dataDir);
    const env = { ...process.env, HOWLNESS_PORT: '0', HOWLNESS_HOST: '127.0.0.1', HOWLNESS_DATA_DIR: dataDir };
    if (edition === 'copilot') env.HOWLNESS_EDITION = 'copilot';
    else delete env.HOWLNESS_EDITION;
    let result;
    if (runtime.kind === 'electron' && !process.argv.includes('--engine-only')) {
      console.log('booting through Electron: electron <app> --check-boot');
      delete env.ELECTRON_RUN_AS_NODE;
      result = await runUntil(runtime.command, [app, '--check-boot'], { env, cwd: app, timeoutMs: 90_000 });
    } else {
      // Electron's binary doubles as Node, the way the shell runs the engine; without it, any Node >= 22.19.
      console.log(`booting the bundled engine on ${runtime.command}${runtime.kind === 'electron' ? ' (as Node)' : ''}`);
      if (runtime.kind === 'electron') env.ELECTRON_RUN_AS_NODE = '1';
      else delete env.ELECTRON_RUN_AS_NODE;
      result = await runUntil(runtime.command, [path.join(app, 'engine', 'main.mjs')], { env, cwd: app, readyLine: 'HOWLNESS_READY ', timeoutMs: 60_000 });
    }
    if (!result.ok) throw new Error(`the payload did not boot (${result.reason}):\n${result.output}`);
    console.log('smoke test passed: installed without install scripts, engine booted');
  } finally {
    // A killed process can still hold its folder on Windows. A temp folder left behind is not a failed smoke test.
    try {
      fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    } catch (error) {
      console.warn(`could not remove ${work}: ${error.message}`);
    }
  }
}

const smokeDir = argValue('--smoke');
if (smokeDir) {
  await smoke(path.resolve(smokeDir));
} else {
  const version = argValue('--version');
  if (!version || !isVersion(version)) {
    console.error('usage: node scripts/package-npm.mjs --version x.y.z [--out dist/npm]\n       node scripts/package-npm.mjs --smoke <payload folder>');
    process.exit(2);
  }
  const edition = argValue('--edition') ?? 'full';
  if (!EDITIONS.includes(edition)) {
    console.error(`unknown edition ${edition}; editions: ${EDITIONS.join(', ')}`);
    process.exit(2);
  }
  await buildPayload(version, path.resolve(argValue('--out') ?? path.join(root, 'dist', edition === 'copilot' ? 'npm-copilot' : 'npm')), edition);
}
