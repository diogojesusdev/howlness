import { spawn } from 'node:child_process';
import { withNodeMode } from './runtime.js';

export interface ExecResult {
  code: number;
  stdout: string;
  stderr: string;
  killed?: boolean;
}

export interface ExecOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  timeoutMs?: number;
  input?: string;
  /** Windows only: pass `args` to the process unquoted (needed to run `cmd.exe /s /c "<line>"`). */
  windowsVerbatimArguments?: boolean;
  /** Windows only: do not hide the process's window (a GUI like Explorer would open invisible). */
  visible?: boolean;
  /** Kills the process when aborted. */
  signal?: AbortSignal;
}

/** Run a process without a shell; never throws on a non-zero exit. */
export function exec(command: string, args: string[], options: ExecOptions = {}): Promise<ExecResult> {
  return new Promise((resolve) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: withNodeMode(command, options.env ? { ...process.env, ...options.env } : process.env),
      windowsHide: !options.visible,
      windowsVerbatimArguments: options.windowsVerbatimArguments,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let killed = false;
    const timer = options.timeoutMs
      ? setTimeout(() => {
        killed = true;
        child.kill();
      }, options.timeoutMs)
      : null;
    const onAbort = () => {
      killed = true;
      child.kill();
    };
    if (options.signal?.aborted) onAbort();
    else options.signal?.addEventListener('abort', onAbort, { once: true });
    // setEncoding decodes across chunk boundaries, so a multi-byte character split between chunks stays whole.
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
      if (stdout.length > 4_000_000) stdout = stdout.slice(-4_000_000);
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
      if (stderr.length > 1_000_000) stderr = stderr.slice(-1_000_000);
    });
    child.on('error', (error) => {
      if (timer) clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: `${stderr}${error.message}`, killed });
    });
    child.on('close', (code) => {
      if (timer) clearTimeout(timer);
      options.signal?.removeEventListener('abort', onAbort);
      resolve({ code: code ?? -1, stdout, stderr, killed });
    });
    if (options.input) child.stdin.write(options.input);
    child.stdin.end();
  });
}

/** Run git in a directory, returning trimmed stdout (throws on failure). */
export async function git(cwd: string, args: string[], timeoutMs = 30_000): Promise<string> {
  const result = await exec('git', args, { cwd, timeoutMs });
  if (result.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed: ${result.stderr.trim() || result.stdout.trim() || `exit ${result.code}`}`);
  }
  return result.stdout.trim();
}
