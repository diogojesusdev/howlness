import fs from 'node:fs';
import path from 'node:path';
import { ensureWindowedNode } from './gui-node.mjs';
import { run } from './proc.mjs';
import { startMenuDir } from './paths.mjs';
import { readState, updateState } from './state.mjs';

export const SHORTCUT_NAME = 'howlness.lnk';
const WINDOW_MINIMIZED = 7;

export const shortcutPath = (env) => {
  const dir = startMenuDir(env);
  return dir ? path.join(dir, SHORTCUT_NAME) : null;
};

/**
 * The one PowerShell call the launcher makes: the documented WScript.Shell way to write a .lnk. A fixed script, no
 * encoded or hidden commands, no Add-Type; every value comes in through the environment, so no path needs quoting.
 */
const SCRIPT = [
  '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:HOWLNESS_LNK)',
  '$s.TargetPath = $env:HOWLNESS_LNK_TARGET',
  '$s.Arguments = $env:HOWLNESS_LNK_ARGS',
  '$s.WorkingDirectory = $env:HOWLNESS_LNK_DIR',
  `$s.WindowStyle = ${WINDOW_MINIMIZED}`,
  "if ($env:HOWLNESS_LNK_ICON) { $s.IconLocation = $env:HOWLNESS_LNK_ICON }",
  "$s.Description = 'howlness'",
  '$s.Save()',
].join('; ');

/**
 * The Start-menu entry (current user, no admin): the window-less copy of node (`<home>\bin\howlnessw.exe`) running
 * `<launcher>\bin\howlness.mjs`, so no console window opens at all (the plain node, minimized, is the fallback).
 * Rewritten only when the node, launcher or icon it points at changed.
 */
export async function ensureShortcut(ctx) {
  const file = shortcutPath(ctx.env);
  if (!file || process.platform !== 'win32') return null;
  const icon = path.join(ctx.layout.launcher, 'icon.ico');
  const spec = { target: ensureWindowedNode(ctx) ?? ctx.node, args: `"${ctx.launcherBin}"`, dir: ctx.layout.home, icon: fs.existsSync(icon) ? icon : '' };
  const recorded = JSON.stringify(spec);
  if (fs.existsSync(file) && readState(ctx.layout.state).shortcut === recorded) return file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const result = await run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', SCRIPT], {
    env: { ...ctx.env, HOWLNESS_LNK: file, HOWLNESS_LNK_TARGET: spec.target, HOWLNESS_LNK_ARGS: spec.args, HOWLNESS_LNK_DIR: spec.dir, HOWLNESS_LNK_ICON: spec.icon },
    timeoutMs: 30_000,
  });
  if (result.code !== 0 || !fs.existsSync(file)) {
    ctx.log.warn(`could not write the start-menu shortcut: ${(result.stderr || result.error || `exit ${result.code}`).trim().slice(0, 300)}`);
    return null;
  }
  updateState(ctx.layout.state, { shortcut: recorded });
  ctx.log.info(`start-menu shortcut written: ${file}`);
  return file;
}

export function removeShortcut(ctx) {
  const file = shortcutPath(ctx.env);
  if (file) fs.rmSync(file, { force: true });
  return file;
}
