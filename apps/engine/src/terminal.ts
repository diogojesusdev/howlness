import { spawn, type ChildProcess } from 'node:child_process';
import type { ServerResponse } from 'node:http';
import { redactText } from './secrets.js';

/** Cap the stream so a runaway command cannot fill the window's memory. */
const MAX_OUTPUT = 2 * 1024 * 1024;

/**
 * The shell the terminal uses. Windows gets PowerShell because the harness's own
 * commands and docs assume it; elsewhere the POSIX shell.
 */
function shellFor(command: string): { file: string; args: string[] } {
  if (process.platform === 'win32') {
    const root = process.env.SystemRoot ?? 'C:\\Windows';
    return {
      file: `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`,
      args: [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy',
        'Bypass',
        '-Command',
        // Windows PowerShell otherwise writes redirected output in the console codepage.
        `[Console]::OutputEncoding = [Text.Encoding]::UTF8; $OutputEncoding = [Text.Encoding]::UTF8; ${command}`,
      ],
    };
  }
  return { file: '/bin/sh', args: ['-c', command] };
}

function killTree(child: ChildProcess): void {
  if (!child.pid) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    child.kill('SIGTERM');
  }
}

/**
 * Runs one command in `cwd` and streams stdout and stderr to the HTTP response
 * as plain UTF-8. Stored secrets are masked on the way out, like every other
 * path from a shell back to the UI.
 *
 * The caller's Stop button aborts the fetch, which closes the response and kills
 * the whole process tree; the same happens when the window disappears mid-command.
 */
export function runCommand(cwd: string, command: string, res: ServerResponse): Promise<void> {
  return new Promise((resolve) => {
    const { file, args } = shellFor(command);
    res.writeHead(200, {
      'content-type': 'text/plain; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
    });

    let child: ChildProcess;
    try {
      child = spawn(file, args, { cwd, env: process.env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (error) {
      res.end(`[error] ${error instanceof Error ? error.message : String(error)}\n`);
      resolve();
      return;
    }

    let sent = 0;
    let finished = false;
    let truncated = false;

    const write = (chunk: Buffer) => {
      if (finished || res.writableEnded) return;
      const text = redactText(chunk.toString('utf8'));
      if (sent >= MAX_OUTPUT) {
        if (!truncated) {
          truncated = true;
          res.write('\n[output truncated]\n');
        }
        return;
      }
      sent += text.length;
      res.write(text);
    };
    child.stdout?.on('data', write);
    child.stderr?.on('data', write);

    const stop = () => {
      if (finished) return;
      finished = true;
      killTree(child);
      if (!res.writableEnded) res.end();
      resolve();
    };
    res.on('close', stop);
    child.on('error', (error) => {
      if (finished) return;
      finished = true;
      if (!res.writableEnded) res.end(`\n[error] ${error.message}\n`);
      resolve();
    });
    child.on('close', (code) => {
      if (finished) return;
      finished = true;
      if (!res.writableEnded) res.end(`\n[exit ${code ?? -1}]\n`);
      resolve();
    });
  });
}
