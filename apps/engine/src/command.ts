import fs from 'node:fs';

/**
 * Starting a located CLI without a shell. On Windows `where` also lists the
 * extensionless npm shim (a sh script that cannot be spawned) and `.cmd` shims
 * cannot be spawned directly either (EINVAL on current Node), so those are run
 * through `cmd.exe /d /s /c "<line>"` with arguments quoted here, never user text.
 */

const isWindowsShim = (file: string) => /\.(cmd|bat)$/i.test(file);
const hasRunnableExtension = (file: string) => /\.(exe|com|cmd|bat)$/i.test(file);

/** The binary to run among the lines of `where <tool>`: on Windows an .exe, then a .cmd/.bat shim. */
export function pickBinary(candidates: string[], platform: NodeJS.Platform = process.platform): string | null {
  const lines = candidates.map((line) => line.trim()).filter(Boolean);
  if (platform !== 'win32') return lines[0] ?? null;
  return lines.find((line) => /\.exe$/i.test(line)) ?? lines.find(isWindowsShim) ?? null;
}

/**
 * A path that can be started: itself when it exists and is runnable, and on Windows an extensionless
 * path (the npm sh shim, or a bare name) becomes its `.exe`, then `.cmd` / `.bat` sibling. Null when none exists.
 */
export function resolveExecutable(
  file: string,
  platform: NodeJS.Platform = process.platform,
  exists: (candidate: string) => boolean = fs.existsSync,
): string | null {
  if (platform !== 'win32') return exists(file) ? file : null;
  if (hasRunnableExtension(file)) return exists(file) ? file : null;
  return ['.exe', '.cmd', '.bat'].map((extension) => `${file}${extension}`).find(exists) ?? null;
}

/** Quotes one argument for a cmd.exe command line; refuses anything cmd would interpret. */
export function quoteCmdArg(arg: string): string {
  if (/["%^&|<>!\r\n]/.test(arg)) throw new Error(`Refusing to pass ${JSON.stringify(arg)} to cmd.exe`);
  return /[\s()]/.test(arg) || arg === '' ? `"${arg}"` : arg;
}

/** How to start `bin args…` without a shell. `verbatim` is `windowsVerbatimArguments`. */
export function buildCommand(bin: string, args: string[], platform: NodeJS.Platform = process.platform): { command: string; args: string[]; verbatim: boolean } {
  if (platform === 'win32' && isWindowsShim(bin)) {
    const line = [bin, ...args].map(quoteCmdArg).join(' ');
    return { command: 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { command: bin, args: [...args], verbatim: false };
}
