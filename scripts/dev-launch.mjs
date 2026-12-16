import { spawn, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDevLoopOf } from './lib/dev-running.mjs';
import { ensureDependencies } from './lib/installed-deps.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const fake = process.argv.slice(2).includes('--fake');
const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
const logDir = path.join(localAppData, 'howlness');
const rootId = crypto.createHash('sha256').update(root.toLowerCase()).digest('hex').slice(0, 10);
const logFile = path.join(logDir, `dev-${rootId}.log`);
const readyFile = path.join(os.tmpdir(), `howlness-dev-${rootId}-${process.pid}.ready`);
const powershell = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');

function isAlreadyRunning() {
  // PowerShell only lists candidates; whether one is *this* checkout's loop is decided in JS (lib/dev-running.mjs).
  const query = `$ErrorActionPreference = 'Stop'; try { `
    + `Get-CimInstance Win32_Process -Filter "Name = 'node.exe'" `
    + `| Where-Object { $_.CommandLine -like '*dev-electron.mjs*' } `
    + `| ForEach-Object { $_.CommandLine } } catch { [Console]::Error.WriteLine($_); exit 3 }`;
  const result = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', query], {
    encoding: 'utf8',
    windowsHide: true,
  });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(result.stderr.trim() || `Process check exited with ${result.status}`);
  return result.stdout.split(/\r?\n/).some((line) => isDevLoopOf(root, line));
}

// The app keeps running in the tray when its window is closed, so "already running" must still show the window.
// Electron's single-instance lock does that: a second copy asks the running one to show its window, then quits.
function showRunningWindow() {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE; // would start Electron as plain Node and show nothing
  try {
    const electronPath = createRequire(import.meta.url)('electron');
    const child = spawn(electronPath, ['.'], {
      cwd: path.join(root, 'apps', 'desktop'),
      env,
      detached: true,
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('error', () => {});
    child.unref();
    return true;
  } catch {
    return false;
  }
}

function wait(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

function killTree(child) {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
  } else {
    child.kill('SIGTERM');
  }
}

async function showFailure(error) {
  const tail = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').trim().split(/\r?\n/).slice(-30).join('\n') : '';
  console.error(`\nhowlness could not start: ${error.message}`);
  if (tail) console.error(`\nRecent log output:\n${tail}`);
  console.error(`\nFull log: ${logFile}`);
  if (process.stdin.isTTY) {
    console.error('\nPress Enter to close this window.');
    await new Promise((resolve) => process.stdin.once('data', resolve));
  }
}

async function main() {
  fs.mkdirSync(logDir, { recursive: true });
  if (isAlreadyRunning()) {
    console.log(showRunningWindow()
      ? 'howlness is already running; asking it to show its window.'
      : 'howlness is already running. Use its tray icon to show or restart it.');
    return;
  }

  if (fs.existsSync(logFile) && fs.statSync(logFile).size > 4 * 1024 * 1024) {
    const previousLog = `${logFile}.1`;
    if (fs.existsSync(previousLog)) fs.unlinkSync(previousLog);
    fs.renameSync(logFile, previousLog);
  }
  fs.appendFileSync(logFile, `\n[${new Date().toISOString()}] Starting ${fake ? 'mock' : 'OpenRouter'} dev app\n`);
  if (fs.existsSync(readyFile)) fs.unlinkSync(readyFile);

  // Here rather than in dev-electron.mjs alone: an install can take longer than the 30 s Electron gets below.
  const installLog = fs.openSync(logFile, 'a');
  try {
    ensureDependencies(root, {
      stdio: ['ignore', installLog, installLog],
      say: (line) => { console.log(line); fs.appendFileSync(logFile, `${line}\n`); },
    });
  } finally {
    fs.closeSync(installLog);
  }

  const log = fs.openSync(logFile, 'a');
  let child;
  let spawnError = null;
  try {
    child = spawn(process.execPath, [
      path.join(root, 'scripts', 'dev-electron.mjs'),
      '--built',
      ...(fake ? ['--fake'] : []),
    ], {
      cwd: root,
      detached: true,
      env: {
        ...process.env,
        ...(fake ? { HOWLNESS_FAKE_MODEL: '1' } : {}),
        HOWLNESS_DEV_READY_FILE: readyFile,
        HOWLNESS_LAUNCH_NODE: process.execPath,
      },
      stdio: ['ignore', log, log],
      windowsHide: true,
    });
    child.on('error', (error) => { spawnError = error; });
    child.unref();
  } finally {
    fs.closeSync(log);
  }

  try {
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      if (fs.existsSync(readyFile)) {
        fs.unlinkSync(readyFile);
        console.log(`howlness started. Log: ${logFile}`);
        return;
      }
      if (spawnError) throw spawnError;
      if (child.exitCode !== null || child.signalCode !== null) {
        throw new Error(`Development process exited before Electron started (exit code ${child.exitCode ?? child.signalCode}).`);
      }
      await wait(100);
    }
    throw new Error('Electron did not start within 30 seconds.');
  } catch (error) {
    if (child.exitCode === null && child.signalCode === null) killTree(child);
    if (fs.existsSync(readyFile)) fs.unlinkSync(readyFile);
    await showFailure(error instanceof Error ? error : new Error(String(error)));
    process.exitCode = 1;
  }
}

main().catch(async (error) => {
  await showFailure(error instanceof Error ? error : new Error(String(error)));
  process.exitCode = 1;
});
