import { spawn } from 'node:child_process';
import fs from 'node:fs';
import type { DesktopUpdateStatus } from '@howlness/protocol';
import { NOT_MANAGED, applyArgs, parseUpdateStatus, sameStatus, statePathOf, type LauncherEnv } from './update-status.js';

export const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60_000;

export interface UpdateManagerOptions {
  /** Null when the app was not started by the launcher. */
  launcher: LauncherEnv | null;
  onChange: (status: DesktopUpdateStatus) => void;
  intervalMs?: number;
}

/**
 * Reports the launcher's update state to the page, and starts the background check while the app runs (it is long-lived,
 * and the launcher only checks when it starts). Everything goes through the launcher: this never downloads anything itself.
 */
export class UpdateManager {
  #options: UpdateManagerOptions;
  #last: DesktopUpdateStatus = NOT_MANAGED;
  #watcher: fs.FSWatcher | null = null;
  #timer: NodeJS.Timeout | null = null;
  #debounce: NodeJS.Timeout | null = null;

  constructor(options: UpdateManagerOptions) {
    this.#options = options;
  }

  status(): DesktopUpdateStatus {
    const launcher = this.#options.launcher;
    if (!launcher) return NOT_MANAGED;
    let json: string | null = null;
    try {
      json = fs.readFileSync(statePathOf(launcher.home), 'utf8');
    } catch {
      // no state yet
    }
    return parseUpdateStatus(json);
  }

  start(): void {
    const launcher = this.#options.launcher;
    if (!launcher) return;
    try {
      this.#watcher = fs.watch(launcher.home, { persistent: false }, (_event, name) => {
        if (name && name !== 'state.json') return;
        if (this.#debounce) clearTimeout(this.#debounce);
        this.#debounce = setTimeout(() => this.#publish(), 300);
      });
      this.#watcher.on('error', () => undefined);
    } catch {
      // the folder is gone: nothing to watch
    }
    this.#timer = setInterval(() => this.checkNow(), this.#options.intervalMs ?? UPDATE_CHECK_INTERVAL_MS);
    this.#timer.unref();
    this.#last = this.status();
  }

  stop(): void {
    this.#watcher?.close();
    this.#watcher = null;
    if (this.#timer) clearInterval(this.#timer);
    if (this.#debounce) clearTimeout(this.#debounce);
  }

  /** `howlness update --background`: detached, so closing the app never kills a download half way. */
  checkNow(): void {
    this.#spawnLauncher(['update', '--background']);
  }

  /** Starts the launcher, which waits for this process to exit, switches to the pending version and starts it. */
  apply(pid = process.pid): void {
    const launcher = this.#options.launcher;
    if (!launcher) throw new Error('howlness was not started by its launcher, so it cannot update itself');
    const child = spawn(launcher.node, applyArgs(launcher.launcher, pid), { cwd: launcher.home, detached: true, stdio: 'ignore', windowsHide: true });
    child.on('error', () => undefined);
    child.unref();
  }

  #spawnLauncher(args: string[]): void {
    const launcher = this.#options.launcher;
    if (!launcher) return;
    try {
      const child = spawn(launcher.node, [launcher.launcher, ...args], { cwd: launcher.home, detached: true, stdio: 'ignore', windowsHide: true });
      child.on('error', () => undefined);
      child.unref();
    } catch {
      // best effort: the next start checks again
    }
  }

  #publish(): void {
    const next = this.status();
    if (sameStatus(next, this.#last)) return;
    this.#last = next;
    this.#options.onChange(next);
  }
}
