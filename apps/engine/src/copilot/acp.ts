import { spawn } from 'node:child_process';
import path from 'node:path';
import { withNodeMode } from '../runtime.js';

/**
 * A very small ACP (Agent Client Protocol) client: JSON-RPC 2.0 over
 * newline-delimited JSON on a child process's stdio. We implement the handful of
 * methods the Copilot CLI server exposes instead of taking an SDK dependency, so
 * the engine bundle stays dependency-free and the wire behaviour is testable.
 *
 * Wire reference: `copilot --acp` (public preview). stdout is protocol only;
 * stderr is the CLI's log. See docs/COPILOT-BACKEND.md.
 */

export interface AcpErrorShape {
  code: number;
  message: string;
  data?: unknown;
}

export class AcpError extends Error {
  code: number;
  data?: unknown;
  constructor(error: AcpErrorShape) {
    super(error.message || `ACP error ${error.code}`);
    this.name = 'AcpError';
    this.code = error.code;
    this.data = error.data;
  }
}

export interface AcpClientOptions {
  /** Executable (absolute path or PATH name). */
  command: string;
  /** Arguments before the ACP flags (empty for the real CLI). */
  args?: string[];
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Called for every `session/update` notification. */
  onNotification: (params: Record<string, unknown>) => void;
  /** Called for server → client requests; the resolved value is sent back. */
  onRequest: (method: string, params: Record<string, unknown>) => Promise<unknown>;
  /** Called once when the process exits, with its stderr tail. */
  onExit?: (error: Error) => void;
}

interface Pending {
  resolve: (value: never) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout | null;
}

const MAX_BUFFER = 8 * 1024 * 1024;
const STDERR_TAIL = 4000;

export class AcpClient {
  #child: ReturnType<typeof spawn>;
  #pending = new Map<number, Pending>();
  #nextId = 1;
  #buffer = '';
  #stderr = '';
  #closed = false;
  #options: AcpClientOptions;
  /** Resolves when the process has exited (already resolved if it did). */
  readonly exited: Promise<void>;

  constructor(options: AcpClientOptions) {
    this.#options = options;
    const child = spawnAcp(options);
    this.#child = child;
    this.exited = new Promise<void>((resolve) => {
      child.on('exit', (code, signal) => this.#handleExit(code, signal, resolve));
    });
    child.on('error', (error) => {
      this.#handleExit(-1, null, () => undefined, error);
    });
    const stdout = child.stdout;
    stdout?.setEncoding('utf8');
    stdout?.on('data', (chunk: string) => this.#onData(chunk));
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      this.#stderr = (this.#stderr + chunk).slice(-STDERR_TAIL);
    });
  }

  get stderrTail(): string {
    return this.#stderr.trim();
  }

  get closed(): boolean {
    return this.#closed;
  }

  request<T = unknown>(method: string, params: Record<string, unknown>, timeoutMs = 60_000): Promise<T> {
    if (this.#closed) return Promise.reject(new Error('the Copilot CLI process is not running'));
    const id = this.#nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = timeoutMs > 0
        ? setTimeout(() => {
          this.#pending.delete(id);
          reject(new Error(`Copilot CLI did not answer ${method} within ${Math.round(timeoutMs / 1000)}s`));
        }, timeoutMs)
        : null;
      timer?.unref?.();
      this.#pending.set(id, { resolve: resolve as (value: never) => void, reject, timer });
      this.#write({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method: string, params: Record<string, unknown>): void {
    if (this.#closed) return;
    this.#write({ jsonrpc: '2.0', method, params });
  }

  respond(id: number | string, result: unknown): void {
    if (this.#closed) return;
    this.#write({ jsonrpc: '2.0', id, result });
  }

  respondError(id: number | string, message: string): void {
    if (this.#closed) return;
    this.#write({ jsonrpc: '2.0', id, error: { code: -32603, message } });
  }

  async close(): Promise<void> {
    if (this.#closed) return;
    this.#closed = true;
    try {
      this.#child.stdin?.end();
    } catch {
      // already gone
    }
    const timer = setTimeout(() => {
      try {
        this.#child.kill();
      } catch {
        // already gone
      }
    }, 1500);
    timer.unref?.();
    await Promise.race([this.exited, new Promise((resolve) => setTimeout(resolve, 2000))]);
    clearTimeout(timer);
  }

  #write(message: unknown): void {
    try {
      this.#child.stdin?.write(`${JSON.stringify(message)}\n`);
    } catch {
      // the exit handler turns pending writes into an error
    }
  }

  #onData(chunk: string): void {
    this.#buffer += chunk;
    if (this.#buffer.length > MAX_BUFFER) {
      this.#buffer = this.#buffer.slice(-MAX_BUFFER);
      this.#failAll(new Error('the Copilot CLI wrote too much data without a newline'));
      return;
    }
    let index: number;
    while ((index = this.#buffer.indexOf('\n')) >= 0) {
      const line = this.#buffer.slice(0, index).trim();
      this.#buffer = this.#buffer.slice(index + 1);
      if (!line) continue;
      let message: Record<string, unknown>;
      try {
        message = JSON.parse(line) as Record<string, unknown>;
      } catch {
        // stdout is reserved for protocol frames; ignore anything else defensively
        continue;
      }
      this.#onMessage(message);
    }
  }

  #onMessage(message: Record<string, unknown>): void {
    const method = typeof message.method === 'string' ? message.method : '';
    const id = message.id;
    if (method) {
      if (method === 'session/update') {
        const params = (message.params ?? {}) as Record<string, unknown>;
        this.#options.onNotification(params);
        return;
      }
      if (typeof id !== 'number' && typeof id !== 'string') return;
      void this.#answer(id, method, (message.params ?? {}) as Record<string, unknown>);
      return;
    }
    if (typeof id !== 'number' && typeof id !== 'string') return;
    const pending = this.#pending.get(Number(id));
    if (!pending) return;
    this.#pending.delete(Number(id));
    if (pending.timer) clearTimeout(pending.timer);
    if (message.error) {
      pending.reject(new AcpError(message.error as AcpErrorShape));
      return;
    }
    pending.resolve(message.result as never);
  }

  async #answer(id: number | string, method: string, params: Record<string, unknown>): Promise<void> {
    try {
      const result = await this.#options.onRequest(method, params);
      this.respond(id, result);
    } catch (error) {
      this.respondError(id, error instanceof Error ? error.message : String(error));
    }
  }

  #handleExit(code: number | null, signal: NodeJS.Signals | null, resolve: () => void, spawnError?: Error): void {
    if (this.#closed && !spawnError) {
      resolve();
      return;
    }
    this.#closed = true;
    const reason = spawnError?.message
      || (code === 0 ? 'the Copilot CLI exited' : `the Copilot CLI exited with code ${code ?? signal}`);
    const detail = this.#stderr ? `\n${this.#stderr.split('\n').slice(-6).join('\n')}` : '';
    const error = new Error(`${reason}${detail}`);
    this.#failAll(error);
    resolve();
    this.#options.onExit?.(error);
  }

  #failAll(error: Error): void {
    for (const [id, pending] of this.#pending) {
      this.#pending.delete(id);
      if (pending.timer) clearTimeout(pending.timer);
      pending.reject(error);
    }
  }
}

/**
 * Spawn the CLI. On Windows an npm shim (`copilot.cmd`) cannot be spawned
 * directly, so a shell command is used for those; the winget install is an
 * `.exe` and is the common case.
 */
export function spawnAcp(options: AcpClientOptions): ReturnType<typeof spawn> {
  const extraArgs = options.args ?? [];
  const env = withNodeMode(options.command, { ...process.env, ...options.env });
  const cwd = options.cwd;
  if (process.platform === 'win32' && /\.(cmd|bat)$/i.test(options.command)) {
    const parts = [options.command, ...extraArgs, '--acp', '--stdio'];
    return spawn('cmd.exe', ['/d', '/s', '/c', parts.map(quoteWindows).join(' ')], {
      cwd,
      env,
      windowsHide: true,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
  }
  return spawn(options.command, [...extraArgs, '--acp', '--stdio'], {
    cwd,
    env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
}

function quoteWindows(value: string): string {
  return /[\s"]/g.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

/** Full command line used for logging/status, e.g. `copilot --acp --stdio`. */
export function describeCommand(command: string, args: string[] = []): string {
  return [command, ...args, '--acp', '--stdio'].map((part) => (/[\s"]/g.test(part) ? `"${part}"` : part)).join(' ');
}

/** The directory of a resolved executable, for diagnostics. */
export function commandDir(command: string): string | null {
  return path.isAbsolute(command) ? path.dirname(command) : null;
}
