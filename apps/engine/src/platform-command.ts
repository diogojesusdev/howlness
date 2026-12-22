/**
 * Commands written on Windows (hooks, an environment's env.json, an eval command) as a Mac or Linux machine can run
 * them: PowerShell scripts go through `pwsh`; what cannot run is refused with the reason instead of "not found".
 */
import { findBinary } from './cli-tools-detect.js';

export const PWSH_HELP = 'https://learn.microsoft.com/powershell/scripting/install/install-powershell-on-macos';

/** Programs that exist only on Windows, as a command's first word. */
const WINDOWS_ONLY = /^(?:cmd|taskkill|findstr|wmic|schtasks|icacls|robocopy|xcopy|.*\.(?:bat|cmd|exe))$/i;
/** `powershell …`, under either Windows name for it. */
const WINDOWS_POWERSHELL = /^(\s*)(?:powershell(?:\.exe)?|pwsh\.exe)(?=\s|$)/i;
/** A command that starts with a script file: `./start.ps1`, `.\start.ps1`, `& "C:\x y\start.ps1"`. */
const SCRIPT_FIRST = /^\s*(?:&\s*)?("[^"]+\.ps1"|'[^']+\.ps1'|[^\s"'|&;<>]+\.ps1)(?=\s|$)/i;
/** A script path anywhere in the command: sh would read its backslashes as escapes. */
const SCRIPT_PATH = /"[^"]*\.ps1"|'[^']*\.ps1'|[^\s"'|&;<>]+\.ps1\b/gi;

export type PlatformCommand = { command: string } | { problem: string };

export function forThisComputer(
  command: string,
  platform: string = process.platform,
  hasPwsh: () => boolean = () => !!findBinary('pwsh'),
): PlatformCommand {
  if (platform === 'win32') return { command };
  let next = command.replace(WINDOWS_POWERSHELL, '$1pwsh').replace(SCRIPT_FIRST, 'pwsh -NoProfile -File $1');
  const first = /^\s*(?:"([^"]+)"|'([^']+)'|(\S+))/.exec(next);
  const program = first?.[1] ?? first?.[2] ?? first?.[3] ?? '';
  if (WINDOWS_ONLY.test(program)) {
    return { problem: `This command is written for Windows ("${program}") and cannot run on this computer. Rewrite it as a shell command.` };
  }
  if (/^\s*pwsh(?=\s|$)/.test(next)) {
    if (!hasPwsh()) return { problem: `This command needs PowerShell, which is not installed. Install PowerShell 7 (pwsh): ${PWSH_HELP}` };
    next = next.replace(SCRIPT_PATH, (file) => file.replace(/\\/g, '/'));
  }
  return { command: next };
}
