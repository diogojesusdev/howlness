import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import type { TerminalClientMessage, TerminalInfo, TerminalProfile, TerminalProfiles, TerminalServerMessage } from '@howlness/protocol';
import type { IPty } from 'node-pty';
import type { WebSocket } from 'ws';
import { redactText } from './secrets.js';
import { nowIso } from './store.js';

/** What the page replays when it (re)attaches: enough for a screenful and a good scroll back, not a whole build log. */
const SCROLLBACK = 512 * 1024;
/** A guard against a runaway loop of "new terminal", not a limit anyone should meet. */
const MAX_TERMINALS = 32;

type PtyModule = typeof import('node-pty');

interface Shell extends TerminalProfile {
  file: string;
  args: string[];
}

interface Terminal {
  info: TerminalInfo;
  pty: IPty | null;
  /** Output chunks kept for a page that attaches later, newest last, at most SCROLLBACK characters. */
  buffer: string[];
  size: number;
  cols: number;
  rows: number;
  sockets: Set<WebSocket>;
}

function onPath(name: string): string | null {
  const dirs = (process.env.PATH ?? process.env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const candidate = path.join(dir, name);
    try {
      if (fs.statSync(candidate).isFile()) return candidate;
    } catch {
      // not in this folder
    }
  }
  return null;
}

function exists(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** The shells this machine has, the preferred one first (as VS Code picks its default profile). */
export function detectShells(): Shell[] {
  const shells: Shell[] = [];
  if (process.platform === 'win32') {
    const root = process.env.SystemRoot ?? 'C:\\Windows';
    const pwsh = onPath('pwsh.exe');
    if (pwsh) shells.push({ id: 'pwsh', label: 'PowerShell', file: pwsh, args: ['-NoLogo'] });
    const windowsPowerShell = `${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`;
    if (exists(windowsPowerShell)) shells.push({ id: 'powershell', label: pwsh ? 'Windows PowerShell' : 'PowerShell', file: windowsPowerShell, args: ['-NoLogo'] });
    const cmd = process.env.ComSpec ?? `${root}\\System32\\cmd.exe`;
    if (exists(cmd)) shells.push({ id: 'cmd', label: 'Command Prompt', file: cmd, args: [] });
    const gitBash = [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]
      .filter((dir): dir is string => !!dir)
      .map((dir) => path.join(dir, 'Git', 'bin', 'bash.exe'))
      .find(exists);
    if (gitBash) shells.push({ id: 'git-bash', label: 'Git Bash', file: gitBash, args: ['--login', '-i'] });
    return shells;
  }
  const seen = new Set<string>();
  const add = (file: string | null | undefined, label?: string) => {
    if (!file || !exists(file)) return;
    const real = fs.realpathSync(file);
    if (seen.has(real)) return;
    seen.add(real);
    const name = path.basename(file);
    shells.push({ id: name, label: label ?? name, file, args: name === 'sh' ? [] : ['-l'] });
  };
  add(process.env.SHELL);
  for (const name of ['zsh', 'bash', 'fish', 'sh']) add(onPath(name));
  return shells;
}

/**
 * The interactive terminals of the Terminal tab: real pseudo-terminals (node-pty), one shell each, started in a
 * scope's folder. They belong to the engine, not to the page, so switching tabs or reloading the window finds them
 * still running; a page attaches over a WebSocket and is sent the recent output first.
 *
 * node-pty is a native module with prebuilt binaries for Windows and macOS. It is loaded on first use, so a machine
 * where it cannot load still boots, and the tab says why instead.
 */
/**
 * node-pty 1.1.0's npm tarball ships its macOS `spawn-helper` without the execute bit (microsoft/node-pty#850), so
 * every `spawn` there fails with "posix_spawnp failed.": the kernel refuses to run a 644 helper. Before the first
 * terminal starts, give the helper node-pty will run its execute bit, looking where node-pty looks for its native
 * module (`package.json` main is `lib/index.js`, so `entry` is that folder's `../`). Throws when a helper is found and
 * cannot be made executable (a read-only install), so the tab reports why instead of failing every spawn.
 */
export function ensureSpawnHelperExecutable(
  entry: string,
  platform: string = process.platform,
  arch: string = process.arch,
  io: { access?: (file: string, mode: number) => void; chmod?: (file: string, mode: number) => void } = {},
): void {
  if (platform !== 'darwin') return;
  const root = path.resolve(path.dirname(entry), '..');
  const helper = [
    path.join(root, 'build', 'Release', 'spawn-helper'),
    path.join(root, 'build', 'Debug', 'spawn-helper'),
    path.join(root, 'prebuilds', `darwin-${arch}`, 'spawn-helper'),
  ].find((file) => fs.existsSync(file));
  if (!helper) return;
  const access = io.access ?? fs.accessSync;
  const chmod = io.chmod ?? fs.chmodSync;
  try {
    access(helper, fs.constants.X_OK);
  } catch {
    chmod(helper, 0o755);
  }
}

/**
 * Whether the Terminal tab is offered on a platform: Windows and macOS, where node-pty ships prebuilt binaries. On Linux
 * it would have to compile, which the published app's install (`--ignore-scripts`) never does, so the tab is not shown.
 */
export function terminalSupported(platform: string = process.platform): boolean {
  return platform === 'win32' || platform === 'darwin';
}

export class TerminalManager {
  #terminals = new Map<string, Terminal>();
  #pty: PtyModule | null = null;
  #loadError: string | null = null;
  #loaded = false;
  #shells: Shell[] | null = null;

  async #module(): Promise<PtyModule | null> {
    if (!this.#loaded) {
      this.#loaded = true;
      if (!terminalSupported()) {
        this.#loadError = 'The terminal is available on Windows and macOS only.';
        return null;
      }
      try {
        const loaded = await import('node-pty');
        // CommonJS through an ESM import: the functions sit on `default` under some loaders.
        this.#pty = (loaded as PtyModule & { default?: PtyModule }).default ?? loaded;
        if (process.platform === 'darwin') {
          let entry: string | null = null;
          try {
            entry = createRequire(import.meta.url).resolve('node-pty');
          } catch {
            // Its own resolution worked a moment ago; without the package entry the spawn will say what is wrong.
          }
          if (entry) {
            try {
              ensureSpawnHelperExecutable(entry);
            } catch (error) {
              this.#pty = null;
              this.#loadError = `The terminal is not available on this machine: ${error instanceof Error ? error.message : String(error)}`;
            }
          }
        }
      } catch (error) {
        this.#loadError = `The terminal is not available on this machine: ${error instanceof Error ? error.message : String(error)}`;
      }
    }
    return this.#pty;
  }

  #shellList(): Shell[] {
    this.#shells ??= detectShells();
    return this.#shells;
  }

  async profiles(): Promise<TerminalProfiles> {
    const pty = await this.#module();
    return {
      available: !!pty,
      error: this.#loadError,
      profiles: this.#shellList().map(({ id, label }) => ({ id, label })),
    };
  }

  list(scopeId: string): TerminalInfo[] {
    return [...this.#terminals.values()].filter((terminal) => terminal.info.scopeId === scopeId).map((terminal) => ({ ...terminal.info }));
  }

  get(id: string): TerminalInfo | null {
    const terminal = this.#terminals.get(id);
    return terminal ? { ...terminal.info } : null;
  }

  async create(scopeId: string, cwd: string, options: { profile?: string; cols?: number; rows?: number } = {}): Promise<TerminalInfo> {
    if (this.#terminals.size >= MAX_TERMINALS) throw Object.assign(new Error(`at most ${MAX_TERMINALS} terminals can be open`), { status: 409 });
    const shell = this.#shell(options.profile);
    // Numbered like VS Code: the second PowerShell of a folder is "PowerShell (2)".
    const siblings = this.list(scopeId).filter((item) => item.profile === shell.id).length;
    const terminal: Terminal = {
      info: {
        id: randomUUID(),
        scopeId,
        title: siblings === 0 ? shell.label : `${shell.label} (${siblings + 1})`,
        profile: shell.id,
        cwd,
        pid: null,
        createdAt: nowIso(),
        exitCode: null,
      },
      pty: null,
      buffer: [],
      size: 0,
      cols: clampSize(options.cols, 80, 2, 500),
      rows: clampSize(options.rows, 24, 2, 200),
      sockets: new Set(),
    };
    await this.#start(terminal, shell);
    this.#terminals.set(terminal.info.id, terminal);
    return { ...terminal.info };
  }

  rename(id: string, title: string): TerminalInfo {
    const terminal = this.#require(id);
    const next = title.trim().slice(0, 80);
    if (!next) throw Object.assign(new Error('a terminal needs a name'), { status: 400 });
    terminal.info.title = next;
    return { ...terminal.info };
  }

  /** Starts a fresh shell in a terminal whose shell exited (or kills the running one first). */
  async restart(id: string): Promise<TerminalInfo> {
    const terminal = this.#require(id);
    this.#kill(terminal);
    terminal.buffer = [];
    terminal.size = 0;
    terminal.info.exitCode = null;
    this.#broadcast(terminal, { type: 'reset' });
    await this.#start(terminal, this.#shell(terminal.info.profile));
    return { ...terminal.info };
  }

  close(id: string): void {
    const terminal = this.#require(id);
    this.#terminals.delete(id);
    this.#kill(terminal);
    for (const socket of terminal.sockets) socket.close(1000, 'closed');
  }

  closeScope(scopeId: string): void {
    for (const terminal of [...this.#terminals.values()]) {
      if (terminal.info.scopeId === scopeId) this.close(terminal.info.id);
    }
  }

  dispose(): void {
    for (const id of [...this.#terminals.keys()]) this.close(id);
  }

  /** A page's connection to one terminal: the recent output first, then everything live, both ways. */
  attach(id: string, socket: WebSocket): void {
    const terminal = this.#terminals.get(id);
    if (!terminal) {
      socket.close(4404, 'terminal not found');
      return;
    }
    terminal.sockets.add(socket);
    const drop = () => terminal.sockets.delete(socket);
    socket.on('close', drop);
    socket.on('error', drop);
    if (terminal.buffer.length) send(socket, { type: 'output', data: terminal.buffer.join('') });
    if (terminal.info.exitCode !== null) send(socket, { type: 'exit', code: terminal.info.exitCode });
    socket.on('message', (raw) => {
      let message: TerminalClientMessage;
      try {
        message = JSON.parse(String(raw)) as TerminalClientMessage;
      } catch {
        return;
      }
      if (message.type === 'input' && typeof message.data === 'string') {
        terminal.pty?.write(message.data);
      } else if (message.type === 'resize') {
        const cols = clampSize(message.cols, terminal.cols, 2, 500);
        const rows = clampSize(message.rows, terminal.rows, 2, 200);
        if (cols === terminal.cols && rows === terminal.rows) return;
        terminal.cols = cols;
        terminal.rows = rows;
        try {
          terminal.pty?.resize(cols, rows);
        } catch {
          // the shell exited between the message and the resize
        }
      }
    });
  }

  #shell(profile: string | undefined): Shell {
    const shells = this.#shellList();
    const shell = (profile && shells.find((item) => item.id === profile)) || shells[0];
    if (!shell) throw Object.assign(new Error('no shell found on this machine'), { status: 500 });
    return shell;
  }

  async #start(terminal: Terminal, shell: Shell): Promise<void> {
    const pty = await this.#module();
    if (!pty) throw Object.assign(new Error(this.#loadError ?? 'the terminal is not available'), { status: 501 });
    const env: Record<string, string> = {};
    for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
    env.TERM = 'xterm-256color';
    env.COLORTERM = 'truecolor';
    env.TERM_PROGRAM = 'howlness';
    const cwd = fs.existsSync(terminal.info.cwd) ? terminal.info.cwd : process.cwd();
    const child = pty.spawn(shell.file, shell.args, { name: 'xterm-256color', cols: terminal.cols, rows: terminal.rows, cwd, env });
    terminal.pty = child;
    terminal.info.pid = child.pid;
    child.onData((chunk) => {
      if (terminal.pty !== child) return;
      // Stored secrets are masked on the way out, like every other path from a shell back to the page.
      const data = redactText(chunk);
      terminal.buffer.push(data);
      terminal.size += data.length;
      while (terminal.size > SCROLLBACK && terminal.buffer.length > 1) terminal.size -= terminal.buffer.shift()!.length;
      this.#broadcast(terminal, { type: 'output', data });
    });
    child.onExit(({ exitCode }) => {
      if (terminal.pty !== child) return;
      terminal.pty = null;
      terminal.info.pid = null;
      terminal.info.exitCode = exitCode;
      this.#broadcast(terminal, { type: 'exit', code: exitCode });
    });
  }

  #kill(terminal: Terminal): void {
    const child = terminal.pty;
    terminal.pty = null;
    terminal.info.pid = null;
    if (!child) return;
    try {
      child.kill();
    } catch {
      // already gone
    }
  }

  #broadcast(terminal: Terminal, message: TerminalServerMessage): void {
    for (const socket of terminal.sockets) send(socket, message);
  }

  #require(id: string): Terminal {
    const terminal = this.#terminals.get(id);
    if (!terminal) throw Object.assign(new Error('terminal not found'), { status: 404 });
    return terminal;
  }
}

function send(socket: WebSocket, message: TerminalServerMessage): void {
  if (socket.readyState !== 1) return;
  // A page that stopped reading is not allowed to grow the engine's memory; it gets the scrollback when it re-attaches.
  if (socket.bufferedAmount > 4_000_000) return;
  socket.send(JSON.stringify(message));
}

function clampSize(value: unknown, fallback: number, min: number, max: number): number {
  const number = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : fallback;
  return Math.min(max, Math.max(min, number));
}
