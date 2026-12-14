import fs from 'node:fs';
import path from 'node:path';
import { ensureWindowedNode } from './gui-node.mjs';
import { run } from './proc.mjs';
import { appEntryDir } from './paths.mjs';
import { readState, updateState } from './state.mjs';

/** The app's entry: a Start-menu shortcut (Windows), an app bundle (macOS), a desktop entry (Linux and the rest). */
export const shortcutName = (platform = process.platform) => (platform === 'win32' ? 'howlness.lnk' : platform === 'darwin' ? 'howlness.app' : 'howlness.desktop');
export const SHORTCUT_NAME = shortcutName();
const WINDOW_MINIMIZED = 7;

export const shortcutPath = (env, platform = process.platform) => path.join(appEntryDir(env, platform), shortcutName(platform));

/** One word for a POSIX shell, in single quotes. */
export const shQuote = (value) => `'${String(value).replace(/'/g, `'\\''`)}'`;

/** One argument of a desktop entry's Exec line, in double quotes (freedesktop Desktop Entry spec, "The Exec key"). */
export const execQuote = (value) => `"${String(value).replace(/[\\"`$]/g, (char) => `\\${char}`)}"`;

/**
 * The executable inside howlness.app. Finder starts an app with launchd's short PATH (no Homebrew, no nvm), so it first
 * takes the PATH of the user's login shell, as a terminal would, and keeps its own when that fails. Then it runs the
 * launcher with the node recorded on first run.
 */
export function macLauncherScript(node, launcherBin) {
  return [
    '#!/bin/sh',
    '# Written by the howlness launcher (npx howlness); rewritten when the paths below change.',
    'if [ -n "$SHELL" ] && [ -x "$SHELL" ]; then',
    '  login_path=$("$SHELL" -lc \'printf %s "$PATH"\' 2>/dev/null)',
    '  if [ -n "$login_path" ]; then PATH=$login_path; export PATH; fi',
    'fi',
    `exec ${shQuote(node)} ${shQuote(launcherBin)} "$@"`,
    '',
  ].join('\n');
}

const xmlEscape = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/**
 * The bundle's Info.plist. LSUIElement keeps the launcher itself out of the Dock: it only starts the app (whose own
 * Electron window has the Dock icon) and runs a background update, so a second icon would just bounce and vanish.
 */
export function macInfoPlist(version) {
  const entries = {
    CFBundleName: 'howlness',
    CFBundleDisplayName: 'howlness',
    CFBundleIdentifier: 'com.howlness.launcher',
    CFBundleExecutable: 'howlness',
    CFBundlePackageType: 'APPL',
    CFBundleShortVersionString: version,
    CFBundleVersion: version,
  };
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    '<dict>',
    ...Object.entries(entries).map(([key, value]) => `  <key>${key}</key>\n  <string>${xmlEscape(value)}</string>`),
    '  <key>LSUIElement</key>',
    '  <true/>',
    '</dict>',
    '</plist>',
    '',
  ].join('\n');
}

/** The Linux desktop entry: the launcher with the recorded node, and the app's icon when the payload had one. */
export function desktopEntry(node, launcherBin, icon) {
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Name=howlness',
    'Comment=Work with coding agents',
    `Exec=${execQuote(node)} ${execQuote(launcherBin)}`,
    ...(icon ? [`Icon=${icon}`] : []),
    'Terminal=false',
    'Categories=Development;',
    'StartupWMClass=howlness',
    '',
  ].join('\n');
}

/** Writes howlness.app (macOS) or howlness.desktop (elsewhere) through a temporary name and a rename. */
function writePosixEntry(ctx, file, spec) {
  const temp = `${file}.tmp-${process.pid}`;
  fs.rmSync(temp, { recursive: true, force: true });
  if (process.platform === 'darwin') {
    const exe = path.join(temp, 'Contents', 'MacOS', 'howlness');
    fs.mkdirSync(path.dirname(exe), { recursive: true });
    fs.writeFileSync(path.join(temp, 'Contents', 'Info.plist'), macInfoPlist(ctx.launcherVersion));
    fs.writeFileSync(exe, macLauncherScript(spec.target, ctx.launcherBin), { mode: 0o755 });
  } else {
    fs.writeFileSync(temp, desktopEntry(spec.target, ctx.launcherBin, spec.icon), { mode: 0o755 });
  }
  fs.rmSync(file, { recursive: true, force: true });
  fs.renameSync(temp, file);
}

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
 * The app's entry. On Windows, the Start-menu shortcut (current user, no admin): the window-less copy of node (`<home>\bin\howlnessw.exe`) running
 * `<launcher>\bin\howlness.mjs`, so no console window opens at all (the plain node, minimized, is the fallback).
 * Rewritten only when the node, launcher or icon it points at changed.
 */
export async function ensureShortcut(ctx) {
  const file = shortcutPath(ctx.env);
  if (process.platform !== 'win32') return ensurePosixEntry(ctx, file);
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

/** macOS and Linux: the app bundle or desktop entry, rewritten only when the node, launcher or icon it names changed. */
function ensurePosixEntry(ctx, file) {
  const icon = path.join(ctx.layout.launcher, 'icon.png');
  const spec = { target: ctx.node, args: ctx.launcherBin, icon: fs.existsSync(icon) ? icon : '', version: ctx.launcherVersion };
  const recorded = JSON.stringify(spec);
  if (fs.existsSync(file) && readState(ctx.layout.state).shortcut === recorded) return file;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    writePosixEntry(ctx, file, spec);
  } catch (error) {
    ctx.log.warn(`could not write ${file}: ${error.message}`);
    return null;
  }
  updateState(ctx.layout.state, { shortcut: recorded });
  ctx.log.info(`app entry written: ${file}`);
  return file;
}

export function removeShortcut(ctx) {
  const file = shortcutPath(ctx.env);
  // The macOS entry is a folder (howlness.app).
  if (file) fs.rmSync(file, { recursive: true, force: true });
  return file;
}
