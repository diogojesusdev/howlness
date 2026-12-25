import { execFile } from 'node:child_process';
import fs from 'node:fs/promises';
import path from 'node:path';

export interface DeviceResult { ok: boolean; text: string }
export interface ToolApproval { title: string; detail: string }

const schema = (properties: Record<string, unknown>, required: string[]) =>
  ({ type: 'object', properties, required, additionalProperties: false });
const text = (description: string) => ({ type: 'string', description });
const relativePath = text('A path relative to the selected folder.');

export const PC_TOOLS = [
  { name: 'pc_list', description: 'List entries in a folder on this PC. Use "." to list the selected folder.',
    parameters: schema({ path: relativePath }, ['path']) },
  { name: 'pc_read', description: 'Read a UTF-8 file on this PC.',
    parameters: schema({ path: relativePath }, ['path']) },
  { name: 'pc_write', description: 'Create or replace a text file on this PC after the user approves.',
    parameters: schema({ path: relativePath, content: text('The entire file content.') }, ['path', 'content']) },
  { name: 'pc_command', description: `Run a command on this PC from the selected folder after approval. Shell: ${process.platform === 'win32' ? 'Windows PowerShell' : 'POSIX sh'}.`,
    parameters: schema({ command: text('The exact command to show the user.') }, ['command']) },
];

const PROTECTED = /^(?:\.git$|\.ssh$|\.gnupg$|\.aws$|\.config$|\.kube$|\.env(?:$|[.-])|\.npmrc|\.netrc|local\.properties|secrets(?:\.|$)|credentials(?:\.|$)|id_(?:rsa|ed25519)|.*\.(?:pem|pfx|key)$)/i;
const MAX_TEXT = 64_000;

function segments(value: unknown): string[] {
  if (typeof value !== 'string' || value.length > 1024 || /[\u0000-\u001f:]/.test(value)
    || path.isAbsolute(value) || path.win32.isAbsolute(value)) throw new Error('Use a path relative to the selected folder.');
  const parts = value.split(/[\\/]/).filter((part) => part !== '.');
  if (parts.some((part) => !part || part === '..' || /[. ]$/.test(part) || PROTECTED.test(part))) {
    throw new Error('This path is outside the selected folder or is reserved for private configuration.');
  }
  return parts;
}

/** Recheck the selection and reject links at each step, including an existing target. */
async function localPath(root: string, parts: string[], allowMissing = false): Promise<string> {
  if (await fs.realpath(root) !== root) throw new Error('Choose the local folder again.');
  let target = root;
  for (const [index, part] of parts.entries()) {
    target = path.join(target, part);
    const info = await fs.lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (allowMissing && index === parts.length - 1 && error.code === 'ENOENT') return null;
      throw error;
    });
    if (info?.isSymbolicLink() || (info?.isFile() && info.nlink > 1)) throw new Error('Linked files and folders are unavailable.');
  }
  return target;
}

function localCommand(command: string, cwd: string, signal: AbortSignal): Promise<DeviceResult> {
  const windows = process.platform === 'win32';
  const file = windows
    ? path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    : '/bin/sh';
  const args = windows ? ['-NoProfile', '-NonInteractive', '-Command', command] : ['-c', command];
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(path|home|userprofile|systemroot|windir|comspec|systemdrive|pathext|temp|tmp|tmpdir|lang|localappdata|appdata)$/i.test(name)));
  return new Promise((resolve) => {
    execFile(file, args, { cwd, env, signal, timeout: 60_000, maxBuffer: 128_000, windowsHide: true },
      (error, stdout, stderr) => {
        const output = [stdout, stderr].filter(Boolean).join('\n').slice(0, MAX_TEXT);
        const reason = error?.killed || signal.aborted
          ? 'The command was interrupted. Check its effect before attempting it again.'
          : error ? `The command failed (${error.code ?? 'unknown status'}).` : 'Command completed.';
        resolve({ ok: !error, text: [reason, output].filter(Boolean).join('\n') });
      });
  });
}

export async function executePcTool(
  root: string | null, name: string, args: Record<string, unknown>,
  approve: (approval: ToolApproval) => Promise<boolean>, signal: AbortSignal,
): Promise<DeviceResult> {
  if (!root || !PC_TOOLS.some((tool) => tool.name === name)) {
    return { ok: false, text: 'This tool is unavailable on this PC for this turn.' };
  }
  try {
    signal.throwIfAborted();
    if (name === 'pc_command') {
      if (typeof args.command !== 'string' || !args.command.trim() || args.command.length > 4000 || args.command.includes('\0')) {
        throw new Error('Provide a command up to 4,000 characters.');
      }
      const accepted = await approve({ title: 'Run a command on this PC?',
        detail: `Folder: ${root}\n\n${args.command}\n\nThis command runs with your account’s permissions.` });
      if (!accepted) return { ok: false, text: 'The user did not approve this command. Do not retry it.' };
      signal.throwIfAborted();
      return await localCommand(args.command, await localPath(root, []), signal);
    }

    const parts = segments(args.path);
    if (!parts.length && name !== 'pc_list') throw new Error('Provide a file path.');
    const target = await localPath(root, parts, name === 'pc_write');
    if (name === 'pc_list') {
      const entries = await fs.readdir(target, { withFileTypes: true });
      const names = entries.filter((entry) => !entry.isSymbolicLink() && !PROTECTED.test(entry.name))
        .sort((a, b) => a.name.localeCompare(b.name)).slice(0, 500)
        .map((entry) => entry.name + (entry.isDirectory() ? '/' : ''));
      return { ok: true, text: names.join('\n') || 'No visible entries.' };
    }
    if (name === 'pc_read') {
      if (!(await fs.stat(target)).isFile()) throw new Error('Choose a regular file.');
      const fd = await fs.open(target, 'r');
      try {
        const buffer = Buffer.alloc(MAX_TEXT + 1);
        const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
        const data = buffer.subarray(0, Math.min(bytesRead, MAX_TEXT));
        if (data.includes(0)) throw new Error('This file is binary.');
        return { ok: true, text: data.toString('utf8') + (bytesRead > MAX_TEXT ? '\n[truncated]' : '') };
      } finally {
        await fd.close();
      }
    }
    if (typeof args.content !== 'string' || Buffer.byteLength(args.content) > MAX_TEXT) {
      throw new Error('Provide text up to 64,000 bytes.');
    }
    const accepted = await approve({ title: 'Write a file on this PC?',
      detail: `${target}\n\n${args.content.slice(0, 1800)}${args.content.length > 1800 ? '\n[preview truncated]' : ''}` });
    if (!accepted) return { ok: false, text: 'The user did not approve this write. Do not retry it.' };
    signal.throwIfAborted();
    await fs.writeFile(await localPath(root, parts, true), args.content, 'utf8');
    return { ok: true, text: `Wrote ${parts.join('/')} on this PC.` };
  } catch (error) {
    return { ok: false, text: error instanceof Error ? error.message : 'The local tool failed.' };
  }
}
