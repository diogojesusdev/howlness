import fs from 'node:fs';
import path from 'node:path';
import { exec } from './exec.js';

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
    const destination = line ? `${dir}:${line}` : dir;
    const result = win
      ? await exec('cmd.exe', ['/d', '/s', '/c', `"code ${line ? '--goto ' : ''}"${destination}""`], { timeoutMs: 15_000, windowsVerbatimArguments: true })
      : await exec('code', [...(line ? ['--goto'] : []), destination], { timeoutMs: 15_000 });
    if (result.code !== 0) throw new Error(`Could not open ${dir} in VS Code (is the "code" command on PATH?): ${result.stderr.trim() || `exit ${result.code}`}`);
    return;
  }
  const result = await exec(win ? 'explorer.exe' : process.platform === 'darwin' ? 'open' : 'xdg-open', [dir], { timeoutMs: 15_000, visible: true });
  const opened = result.code === 0 || (win && result.code === 1 && !result.stderr.trim());
  if (!opened) throw new Error(`Could not open ${dir}: ${result.stderr.trim() || `exit ${result.code}`}`);
}
