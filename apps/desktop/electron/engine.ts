import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { EventEmitter } from 'node:events';
import readline from 'node:readline';
import { parseReadyLine, type EngineInfo, type LaunchSpec } from './logic.js';

export interface EngineSupervisorOptions {
  /** Builds the launch spec for each boot (reads the stored API key at that moment). */
  launch: () => LaunchSpec;
  /** Where the engine's own output goes; defaults to stderr with an `[engine]` prefix. */
  log?: (line: string) => void;
  readyTimeoutMs?: number;
  /** How long engineInfo() waits for a boot that is still running. */
  infoTimeoutMs?: number;
}

const OUTPUT_TAIL = 40;
const DEFAULT_READY_TIMEOUT_MS = 45_000;

/** Kills a process and everything it started (tsx runs the engine in a child). */
export function killTree(child: ChildProcess): void {
  const pid = child.pid;
  if (pid === undefined) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true });
    return;
  }
  try {
    process.kill(-pid, 'SIGKILL');
  } catch {
    try {
      child.kill('SIGKILL');
    } catch {
      // already gone
    }
  }
}

/**
 * Starts the engine, waits for its READY line, hands the port and token to
 * whoever asks, and replaces the process on restart. Emits `ready` (EngineInfo)
 * after every successful boot and `failed` (message) when a background boot fails.
 */
export class EngineSupervisor extends EventEmitter {
  #options: EngineSupervisorOptions;
  #child: ChildProcess | null = null;
  #info: EngineInfo | null = null;
  #generation = 0;
  #waiters: Array<{ resolve: (info: EngineInfo) => void; reject: (error: Error) => void }> = [];
  #lastError: string | null = null;
  /** `failed` makes engineInfo() answer at once; before the first boot it still waits for one. */
  #failed = false;

  constructor(options: EngineSupervisorOptions) {
    super();
    this.#options = options;
  }

  get current(): EngineInfo | null {
    return this.#info;
  }

  get pid(): number | undefined {
    return this.#child?.pid;
  }

  get lastError(): string | null {
    return this.#lastError;
  }

  /** Waits for the engine to be ready: immediately when it is, otherwise until the running boot ends. */
  engineInfo(): Promise<EngineInfo> {
    if (this.#info) return Promise.resolve(this.#info);
    if (this.#failed) return Promise.reject(new Error(this.#lastError ?? 'the engine failed to start'));
    return new Promise((resolve, reject) => {
      const timeoutMs = this.#options.infoTimeoutMs
        ?? Math.max(30_000, this.#options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS);
      const timer = setTimeout(() => {
        this.#waiters = this.#waiters.filter((waiter) => waiter.resolve !== done);
        reject(new Error(this.#lastError ?? 'the engine is not ready'));
      }, timeoutMs);
      const done = (info: EngineInfo) => {
        clearTimeout(timer);
        resolve(info);
      };
      this.#waiters.push({ resolve: done, reject });
    });
  }

  /** Boots a fresh engine, replacing the current one. Rejects with a readable reason. */
  async boot(): Promise<EngineInfo> {
    const generation = ++this.#generation;
    this.#stopChild();
    this.#info = null;
    this.#lastError = null;
    this.#failed = false;

    let spec: LaunchSpec;
    try {
      spec = this.#options.launch();
    } catch (error) {
      throw this.#fail(error instanceof Error ? error.message : String(error));
    }

    const log = this.#options.log ?? ((line: string) => console.error(`[engine] ${line}`));
    const child = spawn(spec.command, spec.args, {
      cwd: spec.cwd,
      env: spec.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
      // A process group on POSIX so killTree can take the tsx child with it.
      detached: process.platform !== 'win32',
    });
    this.#child = child;
    const tail: string[] = [];
    const remember = (line: string) => {
      tail.push(line);
      if (tail.length > OUTPUT_TAIL) tail.shift();
      log(line);
    };

    const info = await new Promise<EngineInfo>((resolve, reject) => {
      let settled = false;
      const finish = (error: Error | null, value?: EngineInfo) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (error) reject(error);
        else resolve(value!);
      };
      const timer = setTimeout(
        () => finish(new Error('the engine did not become ready in time')),
        this.#options.readyTimeoutMs ?? DEFAULT_READY_TIMEOUT_MS,
      );
      child.on('error', (error) => finish(new Error(`could not start the engine: ${error.message}`)));
      child.on('exit', (code, signal) => {
        if (this.#child === child) this.#child = null;
        const wasCurrent = generation === this.#generation;
        if (!settled) {
          finish(new Error(wasCurrent
            ? `the engine exited before it was ready (${signal ?? `code ${code}`})${tail.length ? `:\n${tail.slice(-12).join('\n')}` : ''}`
            : 'superseded by a newer start'));
        } else if (wasCurrent && this.#info) {
          // Crashed after it was ready: the UI sees the socket drop; leave a trace here.
          log(`the engine exited (${signal ?? `code ${code}`})`);
          this.#info = null;
        }
      });
      // Keep reading after READY so the engine never blocks on a full pipe.
      readline.createInterface({ input: child.stderr! }).on('line', remember);
      readline.createInterface({ input: child.stdout! }).on('line', (line) => {
        try {
          const ready = parseReadyLine(line);
          if (ready) finish(null, ready);
          else remember(line);
        } catch (error) {
          finish(error instanceof Error ? error : new Error(String(error)));
        }
      });
    }).catch((error: Error) => {
      if (generation === this.#generation) this.#stopChild();
      else killTree(child);
      throw this.#generation === generation ? this.#fail(error.message) : error;
    });

    if (generation !== this.#generation) {
      // A newer boot or stop() took over while this one was starting.
      killTree(child);
      throw new Error('superseded by a newer start');
    }
    this.#info = info;
    const waiters = this.#waiters;
    this.#waiters = [];
    for (const waiter of waiters) waiter.resolve(info);
    this.emit('ready', info);
    return info;
  }

  /**
   * Boot without awaiting; a failure is reported through the `failed` event. The promise settles when the boot
   * ended either way, so a caller can tell a stopped boot from one still running (and the tests can await it).
   */
  bootInBackground(): Promise<void> {
    return this.boot().then(
      () => undefined,
      (error: Error) => {
        if (error.message === 'superseded by a newer start') return;
        console.error(`[howlness] ${error.message}`);
        this.emit('failed', error.message);
      },
    );
  }

  stop(): void {
    this.#generation += 1;
    this.#stopChild();
    this.#info = null;
  }

  #stopChild(): void {
    const child = this.#child;
    this.#child = null;
    if (child) killTree(child);
  }

  #fail(message: string): Error {
    this.#lastError = message;
    this.#failed = true;
    const waiters = this.#waiters;
    this.#waiters = [];
    for (const waiter of waiters) waiter.reject(new Error(message));
    return new Error(message);
  }
}
