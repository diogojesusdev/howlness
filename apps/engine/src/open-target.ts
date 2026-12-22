import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findBinary } from './cli-tools-detect.js';
import { exec } from './exec.js';

let configuredVsCode: () => string | null | undefined = () => null;

/** Where the path set in Settings is read from, each time VS Code is opened. */
export function useVsCodePath(read: () => string | null | undefined): void {
  configuredVsCode = read;
}

/**
 * The program to start for a path the user typed: quotes from "Copy as path" go, a Mac `.app` bundle means the
 * command line tool inside it, and Windows' `Code.exe` means the `bin\code.cmd` beside it, which hands the folder to
 * the editor and returns.
 */
export function vsCodeProgram(typed: string, platform: string = process.platform, exists: (file: string) => boolean = fs.existsSync): string {
  const file = typed.trim().replace(/^(["'])(.*)\1$/, '$2');
  if (platform === 'darwin' && /\.app\/?$/i.test(file)) return path.posix.join(file, 'Contents/Resources/app/bin/code');
  if (platform === 'win32' && /\.exe$/i.test(file)) {
    const folder = path.win32.join(path.win32.dirname(file), 'bin');
    const shim = ['code.cmd', 'code-insiders.cmd'].map((name) => path.win32.join(folder, name)).find(exists);
    if (shim) return shim;
  }
  return file;
}

/** Why a path typed in Settings cannot be used, or null when it can. */
export function vsCodePathProblem(typed: string, platform: string = process.platform): string | null {
  const program = vsCodeProgram(typed, platform);
  const isFile = (() => { try { return fs.statSync(program).isFile(); } catch { return false; } })();
  return isFile ? null : `There is no program at ${program}.`;
}

/** Without a path in Settings: `code` from PATH, and on a Mac the app itself when `code` was never installed there. */
export function findVsCode(
  platform: string = process.platform,
  onPath: () => string | null = () => findBinary('code'),
  exists: (file: string) => boolean = fs.existsSync,
  home: string = os.homedir(),
): string {
  if (platform !== 'darwin') return 'code';
  const found = onPath();
  if (found) return found;
  const bundles = ['Visual Studio Code.app', 'Visual Studio Code - Insiders.app'];
  return ['/Applications', path.posix.join(home, 'Applications')]
    .flatMap((folder) => bundles.map((bundle) => path.posix.join(folder, bundle, 'Contents/Resources/app/bin/code')))
    .find(exists) ?? 'code';
}

/**
 * Opens a folder in the file manager or in VS Code. Throws an Error with a readable message on failure, because
 * `exec` never throws. Explorer needs a visible window (`windowsHide` would open it hidden) and exits 1 even on
 * success; `code` is code.cmd on Windows and needs cmd.exe.
 */
export async function openTarget(rawDir: string, target: 'folder' | 'vscode', line?: number): Promise<void> {
  const dir = path.resolve(rawDir);
  if (!fs.existsSync(dir)) throw new Error(`The folder does not exist yet: ${dir}`);
  const win = process.platform === 'win32';
  if (target === 'vscode') {
    if (win && /["%\r\n]/.test(dir)) throw new Error('This path cannot be passed safely to VS Code on Windows.');
    if (line !== undefined && (!Number.isInteger(line) || line < 1)) throw new Error('Choose a positive file line.');
    const typed = configuredVsCode()?.trim();
    const problem = typed ? vsCodePathProblem(typed) : null;
    if (problem) throw new Error(`${problem} Check the VS Code path in Settings.`);
    const program = typed ? vsCodeProgram(typed) : findVsCode();
    const destination = line ? `${dir}:${line}` : dir;
    const args = [...(line ? ['--goto'] : []), destination];
    // Another editor's .exe stays running for as long as its window does, so it is started and not waited for.
    if (win && /\.exe$/i.test(program)) {
      spawn(program, args, { detached: true, stdio: 'ignore' }).on('error', () => undefined).unref();
      return;
    }
    const shim = typed ? `"${program}"` : program;
    const result = win
      ? await exec('cmd.exe', ['/d', '/s', '/c', `"${shim} ${line ? '--goto ' : ''}"${destination}""`], { timeoutMs: 15_000, windowsVerbatimArguments: true })
      : await exec(program, args, { timeoutMs: 15_000 });
    if (result.code !== 0) {
      const hint = typed ? 'check the VS Code path in Settings' : 'set the VS Code path in Settings if it is not found';
      throw new Error(`Could not open ${dir} in VS Code (${hint}): ${result.stderr.trim() || `exit ${result.code}`}`);
    }
    return;
  }
  const result = await exec(win ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [dir], { timeoutMs: 15_000, visible: true });
  const opened = result.code === 0 || (win && result.code === 1 && !result.stderr.trim());
  if (!opened) throw new Error(`Could not open ${dir}: ${result.stderr.trim() || `exit ${result.code}`}`);
}
