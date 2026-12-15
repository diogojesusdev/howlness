import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function devElectronEnvironment(env, platform = process.platform) {
  // Electron considers a renamed executable packaged, even when it runs the default development app.
  return platform === 'win32' ? { ...env, HOWLNESS_LAYOUT: 'dev' } : { ...env };
}

/**
 * Keep the Electron distribution intact: its executable needs the DLLs and resources beside it, and the shared
 * node_modules copy must never be edited. A versioned cache also avoids replacing an executable Windows has open.
 */
export function devElectronExecutable({ root, electronPath, editor, brand = editResources }) {
  const icon = path.join(root, 'apps', 'desktop', 'build', 'icon.ico');
  const source = fs.statSync(electronPath);
  const tool = fs.statSync(editor);
  const key = createHash('sha256')
    .update(JSON.stringify([electronPath, source.size, source.mtimeMs, editor, tool.size, tool.mtimeMs]))
    .update(fs.readFileSync(icon))
    .digest('hex').slice(0, 20);
  const cache = path.join(root, '.dev-cache', 'electron');
  const dest = path.join(cache, key);
  const executable = path.join(dest, 'howlness-dev.exe');
  if (fs.existsSync(executable)) return executable;

  fs.mkdirSync(cache, { recursive: true });
  const staging = fs.mkdtempSync(path.join(cache, 'building-'));
  try {
    fs.cpSync(path.dirname(electronPath), staging, { recursive: true });
    const stagedExe = path.join(staging, 'howlness-dev.exe');
    fs.renameSync(path.join(staging, path.basename(electronPath)), stagedExe);
    brand(editor, stagedExe, icon);
    try {
      fs.renameSync(staging, dest);
    } catch (error) {
      // Another launcher may have finished the same cache entry while this one was building.
      if (!fs.existsSync(executable)) throw error;
    }
    return executable;
  } finally {
    fs.rmSync(staging, { recursive: true, force: true });
  }
}

function editResources(editor, executable, icon) {
  const result = spawnSync(editor, [
    executable,
    '--set-icon', icon,
    '--set-version-string', 'FileDescription', 'howlness',
    '--set-version-string', 'ProductName', 'howlness',
    '--set-version-string', 'InternalName', 'howlness',
    '--set-version-string', 'OriginalFilename', 'howlness-dev.exe',
  ], { encoding: 'utf8', windowsHide: true });
  if (result.error || result.status !== 0) {
    throw new Error(`Could not brand the development executable: ${result.error?.message || result.stderr?.trim() || `editor exited with ${result.status}`}`);
  }
}
