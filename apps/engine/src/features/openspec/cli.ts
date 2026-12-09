import path from 'node:path';
import type { OpenSpecCliInfo, OpenSpecDoctorReport, ValidationIssue, ValidationItem, ValidationReport } from '@howlness/protocol';
import { exec, type ExecOptions, type ExecResult } from '../../exec.js';

/**
 * The local OpenSpec CLI: where it is, its version, and the two read-only
 * commands Phase 1 uses (`validate --json`, `doctor --json`). Files stay the
 * source of truth for the UI; the CLI only adds what parsing cannot.
 *
 * `exec` spawns without a shell, so a `.cmd`/`.bat` npm shim is run through
 * `cmd.exe /d /s /c "<line>"` with arguments we quote ourselves (never user text).
 */

export type Runner = (command: string, args: string[], options: ExecOptions) => Promise<ExecResult>;

export const INSTALL_COMMAND = 'npm install -g @fission-ai/openspec@latest';
const LOCATE_TIMEOUT = 10_000;
const VERSION_TIMEOUT = 30_000;
const RUN_TIMEOUT = 90_000;

const isWindowsShim = (file: string) => /\.(cmd|bat)$/i.test(file);

/** The binary to run among the lines of `where openspec`: on Windows an .exe, then a .cmd/.bat shim. */
export function pickBinary(candidates: string[], platform: NodeJS.Platform = process.platform): string | null {
  const lines = candidates.map((line) => line.trim()).filter(Boolean);
  if (platform !== 'win32') return lines[0] ?? null;
  return lines.find((line) => /\.exe$/i.test(line)) ?? lines.find(isWindowsShim) ?? null;
}

/** Quotes one argument for a cmd.exe command line; refuses anything cmd would interpret. */
export function quoteCmdArg(arg: string): string {
  if (/["%^&|<>!\r\n]/.test(arg)) throw new Error(`Refusing to pass ${JSON.stringify(arg)} to cmd.exe`);
  return /[\s()]/.test(arg) || arg === '' ? `"${arg}"` : arg;
}

/** How to start `bin args…` without a shell. */
export function buildCommand(bin: string, args: string[], platform: NodeJS.Platform = process.platform): { command: string; args: string[]; verbatim: boolean } {
  if (platform === 'win32' && isWindowsShim(bin)) {
    const line = [bin, ...args].map(quoteCmdArg).join(' ');
    return { command: 'cmd.exe', args: ['/d', '/s', '/c', `"${line}"`], verbatim: true };
  }
  return { command: bin, args: [...args], verbatim: false };
}

/** `2.3.0` from `openspec --version` or `openspec version --json`. */
export function parseVersion(text: string): string | null {
  const json = extractJson(text) as { version?: unknown } | null;
  if (json && typeof json.version === 'string') return json.version;
  return /\d+\.\d+\.\d+(?:[-+][\w.]+)?/.exec(text)?.[0] ?? null;
}

/** The JSON object in a CLI's stdout, tolerating banners or warnings around it. */
export function extractJson(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return null;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return null;
  }
}

const asString = (value: unknown, fallback = ''): string => (typeof value === 'string' ? value : fallback);
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);

/** `openspec validate … --json` output (it exits 1 when something is invalid, so the code is not used). */
export function parseValidation(stdout: string): Pick<ValidationReport, 'items' | 'totals'> | null {
  const data = extractJson(stdout);
  if (!isRecord(data) || !Array.isArray(data.items)) return null;
  const items: ValidationItem[] = data.items.filter(isRecord).map((item) => ({
    id: asString(item.id, '?'),
    type: asString(item.type, 'item'),
    valid: item.valid === true,
    issues: (Array.isArray(item.issues) ? item.issues : []).filter(isRecord).map((issue): ValidationIssue => ({
      level: asString(issue.level, 'INFO').toUpperCase(),
      path: asString(issue.path),
      message: asString(issue.message),
    })),
  }));
  const totals = isRecord(data.summary) && isRecord(data.summary.totals) ? data.summary.totals : null;
  const count = (key: string, fallback: number) => (totals && typeof totals[key] === 'number' ? (totals[key] as number) : fallback);
  const passed = items.filter((item) => item.valid).length;
  return {
    items,
    totals: { items: count('items', items.length), passed: count('passed', passed), failed: count('failed', items.length - passed) },
  };
}

const describeStatus = (entry: unknown): string => {
  if (typeof entry === 'string') return entry;
  if (isRecord(entry)) {
    const message = entry.message ?? entry.text ?? entry.description;
    if (typeof message === 'string') return [entry.level, message].filter((part) => typeof part === 'string').join(': ');
  }
  return JSON.stringify(entry);
};

/** `openspec doctor --json` output. */
export function parseDoctor(stdout: string): Pick<OpenSpecDoctorReport, 'healthy' | 'root' | 'source' | 'storeId' | 'issues'> | null {
  const data = extractJson(stdout);
  if (!isRecord(data)) return null;
  const root = isRecord(data.root) ? data.root : null;
  const store = isRecord(data.store) ? data.store : null;
  const issues = [
    ...(root && Array.isArray(root.status) ? root.status : []),
    ...(Array.isArray(data.status) ? data.status : []),
  ].map(describeStatus);
  return {
    healthy: root && typeof root.healthy === 'boolean' ? root.healthy : null,
    root: root ? asString(root.path) || null : null,
    source: root ? asString(root.source) || null : null,
    storeId: store ? asString(store.id) || null : null,
    issues,
  };
}

export interface CliOptions {
  runner?: Runner;
  platform?: NodeJS.Platform;
  /** The `openspec.cliPath` setting. */
  configured?: () => string | null | undefined;
  /** `HOWLNESS_OPENSPEC_CLI`: a path, or `none` to act as if the CLI were missing (tests). */
  override?: string | null;
}

const missing = (error: string): OpenSpecCliInfo => ({ found: false, version: null, path: null, error });

export class OpenSpecCli {
  #runner: Runner;
  #platform: NodeJS.Platform;
  #configured: () => string | null | undefined;
  #override: string | null;
  #probe: Promise<OpenSpecCliInfo> | null = null;
  #cached: OpenSpecCliInfo | null = null;

  constructor(options: CliOptions = {}) {
    this.#runner = options.runner ?? exec;
    this.#platform = options.platform ?? process.platform;
    this.#configured = options.configured ?? (() => null);
    this.#override = options.override === undefined ? (process.env.HOWLNESS_OPENSPEC_CLI?.trim() || null) : options.override;
  }

  /** The last probe result, without waiting (null before the first probe ends). */
  get cached(): OpenSpecCliInfo | null {
    return this.#cached;
  }

  async #run(bin: string, args: string[], options: ExecOptions): Promise<ExecResult> {
    const built = buildCommand(bin, args, this.#platform);
    return this.#runner(built.command, built.args, { ...options, windowsVerbatimArguments: built.verbatim || undefined });
  }

  async #locate(): Promise<string | null> {
    if (this.#override) return this.#override.toLowerCase() === 'none' ? null : this.#override;
    const configured = this.#configured()?.trim();
    if (configured) return configured;
    const finder = this.#platform === 'win32' ? 'where' : 'which';
    const found = await this.#runner(finder, ['openspec'], { timeoutMs: LOCATE_TIMEOUT });
    return found.code === 0 ? pickBinary(found.stdout.split(/\r?\n/), this.#platform) : null;
  }

  /** Finds the CLI and asks its version. Cached per engine; `refresh` probes again. */
  info(refresh = false): Promise<OpenSpecCliInfo> {
    if (!this.#probe || refresh) {
      this.#probe = (async () => {
        let result: OpenSpecCliInfo;
        try {
          const bin = await this.#locate();
          if (!bin) {
            result = missing('The OpenSpec CLI was not found on PATH.');
          } else {
            const ran = await this.#run(bin, ['--version'], { timeoutMs: VERSION_TIMEOUT });
            const version = ran.code === 0 ? parseVersion(ran.stdout) : null;
            result = version
              ? { found: true, version, path: bin, error: null }
              : { found: false, version: null, path: bin, error: (ran.stderr || ran.stdout).trim().slice(0, 500) || `${path.basename(bin)} --version failed (exit ${ran.code})` };
          }
        } catch (error) {
          result = missing(error instanceof Error ? error.message : String(error));
        }
        this.#cached = result;
        return result;
      })();
    }
    return this.#probe;
  }

  /** `openspec validate <change> --json`, or `--all` without a change. */
  async validate(root: string, change: string | null = null): Promise<ValidationReport> {
    const cli = await this.info();
    const base: ValidationReport = { ok: false, cli, change, items: [], totals: { items: 0, passed: 0, failed: 0 }, error: null, install: null };
    if (!cli.found || !cli.path) return { ...base, error: cli.error ?? 'The OpenSpec CLI was not found.', install: INSTALL_COMMAND };
    if (change !== null && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(change)) return { ...base, error: 'Invalid change name' };
    const args = change ? ['validate', change, '--type', 'change', '--json', '--no-interactive'] : ['validate', '--all', '--json', '--no-interactive'];
    const ran = await this.#run(cli.path, args, { cwd: root, timeoutMs: RUN_TIMEOUT });
    const parsed = parseValidation(ran.stdout);
    if (!parsed) {
      const reason = ran.killed ? 'openspec validate timed out' : (ran.stderr || ran.stdout).trim().slice(0, 1000) || `openspec validate failed (exit ${ran.code})`;
      return { ...base, error: reason };
    }
    return { ...base, ...parsed, ok: parsed.items.every((item) => item.valid) };
  }

  /** `openspec doctor --json`: how the CLI sees this root. */
  async doctor(root: string): Promise<OpenSpecDoctorReport> {
    const cli = await this.info();
    const base: OpenSpecDoctorReport = { ok: false, cli, healthy: null, root: null, source: null, storeId: null, issues: [], error: null, install: null };
    if (!cli.found || !cli.path) return { ...base, error: cli.error ?? 'The OpenSpec CLI was not found.', install: INSTALL_COMMAND };
    const ran = await this.#run(cli.path, ['doctor', '--json'], { cwd: root, timeoutMs: RUN_TIMEOUT });
    const parsed = parseDoctor(ran.stdout);
    if (!parsed) return { ...base, error: (ran.stderr || ran.stdout).trim().slice(0, 1000) || `openspec doctor failed (exit ${ran.code})` };
    return { ...base, ...parsed, ok: parsed.healthy !== false };
  }

  /** Runs the CLI with `args` (built by the feature, never user text); null when the CLI is not found. */
  async exec(args: string[], options: ExecOptions = {}): Promise<ExecResult | null> {
    const cli = await this.info();
    if (!cli.found || !cli.path) return null;
    return this.#run(cli.path, args, { timeoutMs: RUN_TIMEOUT, ...options });
  }

  /** How to start `bin args…` on this platform (npm and npx are `.cmd` shims on Windows). */
  command(bin: string, args: string[]): { command: string; args: string[]; verbatim: boolean } {
    const shim = this.#platform === 'win32' && !/\.(exe|cmd|bat)$/i.test(bin) ? `${bin}.cmd` : bin;
    return buildCommand(shim, args, this.#platform);
  }

  /** Runs another tool (npm, npx) the way the CLI is run. */
  async run(bin: string, args: string[], options: ExecOptions): Promise<ExecResult> {
    const built = this.command(bin, args);
    return this.#runner(built.command, built.args, { ...options, windowsVerbatimArguments: built.verbatim || undefined });
  }
}
