import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  HarnessArea,
  HarnessChange,
  HarnessCheck,
  HarnessPendingSession,
  HarnessStatus,
  Scope,
} from '@howlness/protocol';
import type { SettingsStore } from './config.js';
import { repoStatus } from './git.js';
import { paths, randomToken } from './paths.js';
import type { ScopeStore } from './scopes.js';
import { nowIso, readJson, writeJson } from './store.js';
import type { EventHub } from './ws.js';
import { underElectron } from './runtime.js';

/** Exit code the dev launcher understands as "start me again". */
export const RESTART_EXIT_CODE = 75;
const PROBE_TIMEOUT_MS = 90_000;
const POLL_MS = 3_000;
const AUTO_DELAY_MS = 10_000;
const SNOOZE_MS = 10 * 60 * 1000;
/** How long the engine waits for the desktop shell to take a restart request. */
const RESTART_WAIT_MS = 20_000;
const MAX_CHANGED = 200;

const fail = (message: string, status = 400) => Object.assign(new Error(message), { status });

/** The parts of the checkout that decide what a restart picks up. */
export const WATCHED: Array<{ rel: string; area: HarnessArea }> = [
  { rel: 'apps/engine/src', area: 'engine' },
  { rel: 'apps/engine/package.json', area: 'engine' },
  { rel: 'apps/engine/tsconfig.json', area: 'engine' },
  { rel: 'packages/protocol/src', area: 'types' },
  { rel: 'apps/desktop/src', area: 'ui' },
  { rel: 'apps/desktop/electron', area: 'shell' },
  { rel: 'package.json', area: 'engine' },
];

const WATCHED_EXTENSIONS = new Set([
  '.ts', '.tsx', '.js', '.mjs', '.cjs', '.svelte', '.css', '.json', '.html', '.md', '.yml', '.yaml',
]);

const SKIP_DIRS = new Set(['node_modules', 'dist', 'target', '.git', '.svelte-kit', 'gen']);

export interface HarnessFile extends HarnessChange {
  stamp: string;
  /** Last write time: the shell's baseline is when it started, not when the engine booted. */
  mtimeMs: number;
}

export interface ApplyPlan {
  allowed: boolean;
  /** Sessions the restart would still interrupt. */
  pending: HarnessPendingSession[];
  reason?: string;
}

/**
 * Decides whether an apply may proceed. Kept pure so the refusal rules are
 * testable without an engine: `turn` applies are requested by the session that
 * is running them, so that one session does not block its own restart.
 */
export function planApply(input: {
  pending: HarnessPendingSession[];
  force?: boolean;
  when?: 'now' | 'turn';
  by?: string | null;
}): ApplyPlan {
  const when = input.when ?? 'now';
  const pending = input.pending.filter((session) => !(when === 'turn' && input.by && session.id === input.by));
  if (pending.length > 0 && input.force !== true) {
    return {
      allowed: false,
      pending,
      reason: `A restart now would interrupt ${pending.map((session) => `"${session.title}" (${session.state})`).join(', ')}. `
        + 'Ask the user whether that is fine, then call again with force.',
    };
  }
  return { allowed: true, pending };
}

/** `node --require … --import … main.ts` — exactly how this process was started. */
export function relaunchCommand(execPath = process.execPath, execArgv = process.execArgv, argv = process.argv): string[] {
  return [execPath, ...execArgv, ...argv.slice(1)];
}

export function looksLikeCheckout(dir: string): boolean {
  try {
    if (!fs.existsSync(path.join(dir, 'package.json'))) return false;
    return fs.existsSync(path.join(dir, 'apps', 'engine', 'src', 'main.ts'))
      && fs.existsSync(path.join(dir, 'packages', 'protocol', 'src', 'index.ts'));
  } catch {
    return false;
  }
}

/**
 * Finds the source checkout the running engine was started from: in dev that is
 * the repository, in a packaged build the bundled engine has none (there is no
 * code to change, so the capability is simply absent).
 */
export function detectSourceRoot(from: string = import.meta.dirname): string | null {
  const override = process.env.HOWLNESS_SOURCE_ROOT?.trim();
  if (override && path.isAbsolute(override) && looksLikeCheckout(override)) return path.resolve(override);
  let dir = path.resolve(from);
  for (let depth = 0; depth < 6; depth += 1) {
    if (looksLikeCheckout(dir)) return dir;
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

function* walk(dir: string, depth = 0): Generator<string> {
  if (depth > 12) return;
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      yield* walk(full, depth + 1);
    } else if (entry.isFile()) {
      if (!WATCHED_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) continue;
      yield full;
    }
  }
}

/** One content stamp per file: change detection is exact, not timestamp-dependent. */
export function scanHarnessTree(root: string, watched = WATCHED): Map<string, HarnessFile> {
  const files = new Map<string, HarnessFile>();
  for (const item of watched) {
    const full = path.join(root, item.rel);
    let stat: fs.Stats;
    try {
      stat = fs.statSync(full);
    } catch {
      continue;
    }
    const candidates: Iterable<string> = stat.isDirectory() ? walk(full) : [full];
    for (const file of candidates) {
      let stamp: string;
      let mtimeMs: number;
      try {
        const bytes = fs.readFileSync(file);
        stamp = `${bytes.length}:${crypto.createHash('sha1').update(bytes).digest('base64url').slice(0, 16)}`;
        mtimeMs = fs.statSync(file).mtimeMs;
      } catch (error) {
        if (process.env.HOWLNESS_DEBUG) console.error(`[harness] cannot read ${file}:`, error);
        continue;
      }
      const relative = path.relative(root, file).split(path.sep).join('/');
      files.set(relative, { path: relative, area: item.area, stamp, mtimeMs });
    }
  }
  return files;
}

/** Files that appeared, disappeared or changed since `before`. */
export function diffHarnessTree(before: Map<string, HarnessFile>, after: Map<string, HarnessFile>): HarnessChange[] {
  const changed: HarnessChange[] = [];
  for (const [file, entry] of after) {
    const previous = before.get(file);
    if (!previous || previous.stamp !== entry.stamp) changed.push({ path: entry.path, area: entry.area });
  }
  for (const [file, entry] of before) {
    if (!after.has(file)) changed.push({ path: entry.path, area: entry.area });
  }
  return changed.sort((a, b) => a.path.localeCompare(b.path)).slice(0, MAX_CHANGED);
}

/**
 * The shell is a separate process that outlives engine restarts, so "what is pending"
 * for it is judged against when the shell started, not against the engine's boot
 * snapshot (which a restart re-takes and would hide a change the shell has not loaded).
 */
export function withShellBaseline(
  changed: HarnessChange[],
  current: Map<string, HarnessFile>,
  shellStartedAt: number | null,
  hasShell: boolean,
): HarnessChange[] {
  if (!hasShell) return changed.filter((file) => file.area !== 'shell');
  if (shellStartedAt === null) return changed;
  const kept = changed.filter((file) => file.area !== 'shell');
  for (const file of current.values()) {
    if (file.area === 'shell' && file.mtimeMs > shellStartedAt) kept.push({ path: file.path, area: 'shell' });
  }
  return kept.sort((a, b) => a.path.localeCompare(b.path)).slice(0, MAX_CHANGED);
}

/** Bundles the shell sources the way dev-electron.mjs does, so a syntax error is caught before the app relaunches. */
export async function buildShellProbe(root: string, outDir: string): Promise<{ ok: boolean; output: string }> {
  const esbuild = await import('esbuild');
  try {
    await esbuild.build({
      absWorkingDir: root,
      entryPoints: ['apps/desktop/electron/main.ts', 'apps/desktop/electron/preload.ts'],
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node24',
      external: ['electron'],
      outdir: outDir,
      logLevel: 'silent',
    });
    return { ok: true, output: '' };
  } catch (error) {
    const errors = (error as { errors?: import('esbuild').Message[] }).errors;
    const text = errors?.length
      ? (await esbuild.formatMessages(errors, { kind: 'error', color: false })).join('\n')
      : error instanceof Error ? error.message : String(error);
    return { ok: false, output: `The desktop shell does not build:\n${text.trim()}` };
  }
}

export interface HarnessHostOptions {
  scopes: ScopeStore;
  settings: SettingsStore;
  hub: EventHub;
  /** Sessions a restart would interrupt right now. */
  pendingSessions: () => HarnessPendingSession[];
  /** Overrides for tests; production resolves the checkout itself. */
  root?: string | null;
  supervised?: boolean;
  /** When the desktop shell started (ms since the epoch); the shell's own files are compared against it. */
  shellStartedAt?: number | null;
  bootedAt?: string;
  /** Idle time before an automatic restart; tests shrink it to zero. */
  autoDelayMs?: number;
  /** Test seams: a fake boot check and a fake restart transport. */
  testHooks?: {
    probe?: () => Promise<HarnessCheck>;
    restart?: (by: string) => void;
  };
}

/**
 * Owns everything about the harness changing itself: the source scope, what
 * differs from the running code, the sandbox boot that proves a change starts,
 * and the restart that applies it (warned about, requested, or automatic).
 */
export class HarnessHost {
  #scopes: ScopeStore;
  #settings: SettingsStore;
  #hub: EventHub;
  #pendingSessions: () => HarnessPendingSession[];
  #supervised: boolean;
  #shellStartedAt: number | null;
  #root: string | null;
  #scope: Scope | null = null;
  #reason: string | null = null;
  #bootedAt: string;
  #boot: Map<string, HarnessFile> = new Map();
  #changed: HarnessChange[] = [];
  #branch: string | null = null;
  #check: HarnessCheck | null = null;
  #pendingApply: { by: string; sessionId: string | null; at: string; relaunch: boolean } | null = null;
  #autoApplyAt: number | null = null;
  #snoozedUntil = 0;
  #restarting = false;
  #restartFallback: NodeJS.Timeout | null = null;
  /** Fingerprint whose auto-apply probe failed; retried only when the code changes again. */
  #autoFailedFor = '';
  #timer: NodeJS.Timeout | null = null;
  #lastPublished = '';
  #applied: { appliedAt?: string | null } = {};
  #publishing = false;
  #testProbe?: () => Promise<HarnessCheck>;
  #testRestart?: (by: string) => void;
  #autoDelayMs: number;

  constructor(options: HarnessHostOptions) {
    this.#scopes = options.scopes;
    this.#settings = options.settings;
    this.#hub = options.hub;
    this.#pendingSessions = options.pendingSessions;
    this.#supervised = options.supervised === true;
    const startedAt = options.shellStartedAt !== undefined ? options.shellStartedAt : Number(process.env.HOWLNESS_SHELL_STARTED_AT);
    this.#shellStartedAt = typeof startedAt === 'number' && Number.isFinite(startedAt) ? startedAt : null;
    this.#bootedAt = options.bootedAt ?? nowIso();
    this.#root = options.root === undefined ? detectSourceRoot() : options.root;
    this.#applied = readJson<{ appliedAt?: string | null }>(paths.harness(), {});
    this.#testProbe = options.testHooks?.probe;
    this.#testRestart = options.testHooks?.restart;
    this.#autoDelayMs = Math.max(0, options.autoDelayMs ?? AUTO_DELAY_MS);
    this.#adopt();
    this.#boot = this.#root ? scanHarnessTree(this.#root) : new Map();
  }

  /** Registers the source as the self scope once; no-op without a checkout. */
  #adopt(): void {
    if (!this.#root) {
      this.#reason = 'This build runs from a packaged engine, so there is no source checkout to change. '
        + 'Run the app from a clone (npm run app) or set HOWLNESS_SOURCE_ROOT.';
      return;
    }
    try {
      this.#scope = this.#scopes.ensureSelf(this.#root);
    } catch (error) {
      this.#reason = error instanceof Error ? error.message : String(error);
      this.#root = null;
    }
  }

  get root(): string | null {
    return this.#root;
  }

  get scope(): Scope | null {
    return this.#scope;
  }

  get supervised(): boolean {
    return this.#supervised;
  }

  start(): void {
    if (!this.#root) return;
    void this.refreshBranch();
    this.#scan();
    void this.#publishIfChanged();
    this.#timer = setInterval(() => this.poll(), POLL_MS);
    this.#timer.unref?.();
    if (process.env.HOWLNESS_DEBUG) console.error(`[harness] source: ${this.#root}`);
  }

  stop(): void {
    if (this.#timer) clearInterval(this.#timer);
    this.#timer = null;
    if (this.#restartFallback) clearTimeout(this.#restartFallback);
    this.#restartFallback = null;
  }

  // ---------- state ----------

  snapshot(): HarnessStatus {
    const pending = this.#pendingSessions();
    const changed = this.#changed;
    return {
      root: this.#root,
      available: !!this.#root,
      reason: this.#reason,
      scopeId: this.#scope?.id ?? null,
      branch: this.#branch,
      changed,
      requiresRestart: changed.some((file) => file.area === 'engine' || file.area === 'types'),
      requiresRelaunch: changed.some((file) => file.area === 'shell'),
      uiChanged: changed.some((file) => file.area === 'ui'),
      pending,
      autoApply: this.#settings.get().harness?.autoApply === true,
      autoApplyAt: this.#autoApplyAt ? new Date(this.#autoApplyAt).toISOString() : null,
      scheduledAt: this.#pendingApply?.at ?? null,
      scheduledBy: this.#pendingApply?.by ?? null,
      restarting: this.#restarting,
      snoozedUntil: this.#snoozedUntil > Date.now() ? new Date(this.#snoozedUntil).toISOString() : null,
      check: this.#check,
      bootedAt: this.#bootedAt,
      appliedAt: this.#applied.appliedAt ?? null,
    };
  }

  /** Fresh status: rescans the tree and refreshes the branch. */
  async status(): Promise<HarnessStatus> {
    this.#scan();
    await this.refreshBranch();
    await this.#publishIfChanged();
    return this.snapshot();
  }

  async refreshBranch(): Promise<void> {
    if (!this.#root) return;
    try {
      const status = await repoStatus(this.#root);
      this.#branch = status.branch ?? null;
    } catch {
      this.#branch = null;
    }
  }

  #scan(): void {
    if (!this.#root) return;
    const current = scanHarnessTree(this.#root);
    this.#changed = withShellBaseline(diffHarnessTree(this.#boot, current), current, this.#shellStartedAt, this.#supervised);
  }

  /** One polling step: rescan, release a waiting apply, maybe auto-apply. */
  poll(): void {
    if (this.#publishing) return;
    this.#scan();
    this.#maybeApply();
    this.#maybeAuto();
    void this.#publishIfChanged();
  }

  /** A readable digest for the agent's harness_status tool. */
  async describe(): Promise<string> {
    const status = await this.status();
    if (!status.available) return `The harness source is not available: ${status.reason ?? 'unknown reason'}`;
    const lines = [`Harness source: ${status.root}${status.branch ? ` (git ${status.branch})` : ' (not a git checkout)'}`];
    lines.push(`Running the code booted at ${status.bootedAt}${status.appliedAt ? `; last applied ${status.appliedAt}` : ''}.`);
    if (status.changed.length === 0) {
      lines.push('Nothing on disk differs from the code this engine booted with.');
    } else {
      lines.push(`${status.changed.length} file(s) differ from the running code:`);
      for (const file of status.changed.slice(0, 20)) lines.push(`- [${file.area}] ${file.path}`);
      if (status.changed.length > 20) lines.push(`- … and ${status.changed.length - 20} more`);
      lines.push(status.requiresRestart || status.requiresRelaunch
        ? 'Applying restarts the harness' + (status.requiresRelaunch ? ' and relaunches the app window.' : '.')
        : 'A restart does not apply these: only UI files changed (Vite reloads them).');
      if (status.requiresRelaunch) lines.push('The desktop shell (apps/desktop/electron) changed too: applying it relaunches the app window.');
    }
    lines.push(status.pending.length > 0
      ? `A restart would interrupt: ${status.pending.map((session) => `"${session.title}" (${session.state})`).join(', ')}.`
      : 'No session is running: a restart interrupts nothing.');
    if (status.scheduledAt) lines.push(`A restart is already requested (${status.scheduledAt}, by ${status.scheduledBy}).`);
    if (status.autoApply) lines.push('Auto-restart when idle is on.');
    if (status.check) {
      lines.push(`Last boot check: ${status.check.ok ? 'the new engine started' : 'FAILED'} (${status.check.durationMs}ms).`);
    }
    return lines.join('\n');
  }

  // ---------- the sandbox boot ----------

  /**
   * Boots the code on disk in a throwaway data folder and port. A change that
   * cannot even start is refused here, while the running engine stays alive.
   */
  async check(): Promise<HarnessCheck> {
    if (!this.#root) throw fail('There is no source checkout to boot a new engine from.', 409);
    if (this.#testProbe) {
      const check = await this.#testProbe();
      this.#check = check;
      await this.#publishIfChanged();
      return check;
    }
    const started = performance.now();
    const dataDir = path.join(paths.root(), `harness-probe-${randomToken().slice(0, 8)}`);
    fs.mkdirSync(dataDir, { recursive: true });
    let output = '';
    const append = (text: string) => {
      output = (output + text).slice(-12_000);
    };
    let child: ReturnType<typeof spawn> | null = null;
    let ok = false;
    try {
      const [command, ...args] = relaunchCommand();
      child = spawn(command!, args, {
        cwd: process.cwd(),
        env: {
          ...process.env,
          HOWLNESS_PORT: '0',
          HOWLNESS_DATA_DIR: dataDir,
          HOWLNESS_TOKEN: randomToken(),
          HOWLNESS_PROBE: '1',
          HOWLNESS_SUPERVISED: '0',
          // Under the desktop shell this process is the Electron binary: the probe is another Node-mode copy of it.
          ...(underElectron ? { ELECTRON_RUN_AS_NODE: '1' } : {}),
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });
      ok = await new Promise<boolean>((resolve) => {
        let timer: NodeJS.Timeout | undefined;
        const finish = (value: boolean) => {
          if (timer) clearTimeout(timer);
          resolve(value);
        };
        timer = setTimeout(() => {
          append(`\nThe new engine did not report ready within ${PROBE_TIMEOUT_MS / 1000}s.`);
          finish(false);
        }, PROBE_TIMEOUT_MS);
        child!.stdout?.on('data', (chunk: Buffer) => {
          const text = String(chunk);
          if (text.includes('HOWLNESS_READY')) finish(true);
          else append(text);
        });
        child!.stderr?.on('data', (chunk: Buffer) => append(String(chunk)));
        child!.on('error', (error) => {
          append(`\n${error.message}`);
          finish(false);
        });
        child!.on('exit', (code) => {
          append(`\nThe new engine exited before it was ready (code ${code}).`);
          finish(false);
        });
      });
      // A shell change must also build: a syntax error there would otherwise only show once the window relaunches.
      if (ok && this.#changed.some((file) => file.area === 'shell')) {
        const built = await buildShellProbe(this.#root, path.join(dataDir, 'shell-build'));
        if (!built.ok) {
          ok = false;
          append(`\n${built.output}`);
        }
      }
    } catch (error) {
      append(`\n${error instanceof Error ? error.message : String(error)}`);
    } finally {
      if (child) {
        try {
          child.kill();
          setTimeout(() => child!.kill('SIGKILL'), 2_000).unref?.();
        } catch {
          // already gone
        }
      }
      // A probe engine that is still shutting down can hold files for a moment.
      try {
        fs.rmSync(dataDir, { recursive: true, force: true });
      } catch {
        // a leftover probe folder in the data dir is harmless
      }
    }
    const check: HarnessCheck = {
      ok,
      at: nowIso(),
      durationMs: Math.round(performance.now() - started),
      output: output.trim(),
    };
    this.#check = check;
    await this.#publishIfChanged();
    return check;
  }

  // ---------- applying ----------

  /**
   * Proves the new code boots, then restarts.
   *
   * `when: 'turn'` is the agent path: the restart waits for the session that
   * asked to finish its turn, so its final message is not lost. `when: 'now'`
   * is the button in the UI, which confirms first.
   */
  async apply(input: { when?: 'now' | 'turn'; force?: boolean; by?: string | null; note?: string } = {}): Promise<{
    ok: boolean;
    text: string;
    status: HarnessStatus;
  }> {
    const status = await this.status();
    if (!status.available) throw fail(status.reason ?? 'The harness source is not available.', 409);
    if (this.#restarting) throw fail('A restart is already on its way.', 409);
    if (!status.requiresRestart && !status.requiresRelaunch) {
      throw fail('Nothing to apply: the engine already runs the code on disk.', 409);
    }
    const plan = planApply({ pending: status.pending, force: input.force, when: input.when, by: input.by });
    if (!plan.allowed) throw fail(plan.reason ?? 'A restart would interrupt another session.', 409);

    const check = await this.check();
    if (!check.ok) {
      const tail = check.output.split('\n').slice(-24).join('\n');
      throw fail(`The new code did not start, so the harness was not touched:\n${tail}`, 400);
    }
    const when = input.when ?? 'now';
    const relaunch = status.requiresRelaunch;
    const relaunchNote = relaunch ? ' The app window relaunches too, because the desktop shell changed.' : '';
    if (when === 'turn' && input.by) {
      this.#pendingApply = { by: input.by, sessionId: input.by, at: nowIso(), relaunch };
      await this.#publishIfChanged();
      return {
        ok: true,
        text: `The new engine booted in a sandbox (${check.durationMs}ms), so the change is safe to apply. `
          + `The restart happens when this turn ends.${relaunchNote}`,
        status: this.snapshot(),
      };
    }
    this.#requestRestart(input.by ?? 'ui', relaunch);
    return {
      ok: true,
      text: `The new engine booted in a sandbox (${check.durationMs}ms). Restarting the harness now to apply the change.${relaunchNote}`,
      status: this.snapshot(),
    };
  }

  /** Called when a session finishes a turn, to release a `when: 'turn'` apply. */
  onSessionSettled(sessionId: string): void {
    if (!this.#pendingApply || this.#pendingApply.sessionId !== sessionId) return;
    this.#pendingApply = { ...this.#pendingApply, sessionId: null };
    // Let the run.end event and the final timeline write land first.
    setTimeout(() => this.#maybeApply(), 500).unref?.();
  }

  #maybeApply(): void {
    const pending = this.#pendingApply;
    if (!pending || pending.sessionId) return;
    const busy = this.#pendingSessions();
    if (busy.length > 0) {
      void this.#publishIfChanged();
      return;
    }
    this.#requestRestart(pending.by, pending.relaunch);
  }

  #requestRestart(by: string, relaunch = false): void {
    if (this.#restarting) return;
    this.#restarting = true;
    this.#pendingApply = null;
    this.#autoApplyAt = null;
    writeJson(paths.harness(), {
      appliedAt: nowIso(),
      by,
      files: this.#changed.map((file) => file.path),
    });
    this.#applied = { appliedAt: nowIso() };
    void this.#publishIfChanged();
    this.#hub.publish({ type: 'harness.restart', sessionId: '', reason: by, ...(relaunch ? { relaunch: true } : {}) });
    if (this.#testRestart) {
      this.#testRestart(by);
      return;
    }
    if (this.#supervised) {
      // The desktop shell owns this process: the UI asks it to restart, then reloads.
      this.#restartFallback = setTimeout(() => {
        this.#restarting = false;
        this.#restartFallback = null;
        void this.#publishIfChanged();
      }, RESTART_WAIT_MS);
      this.#restartFallback.unref?.();
      return;
    }
    // In dev the launcher respawns the engine on this exit code.
    setTimeout(() => process.exit(RESTART_EXIT_CODE), 400);
  }

  // ---------- automatic applies ----------

  #maybeAuto(): void {
    const status = this.snapshot();
    const eligible = status.autoApply
      && (status.requiresRestart || status.requiresRelaunch)
      && status.pending.length === 0
      && !this.#pendingApply
      && !this.#restarting
      && this.#snoozedUntil <= Date.now()
      && this.#autoFailedFor !== this.#fingerprint();
    if (!eligible) {
      if (this.#autoApplyAt) {
        this.#autoApplyAt = null;
        void this.#publishIfChanged();
      }
      return;
    }
    if (!this.#autoApplyAt) {
      this.#autoApplyAt = Date.now() + this.#autoDelayMs;
      void this.#publishIfChanged();
      return;
    }
    if (Date.now() >= this.#autoApplyAt) {
      this.#autoApplyAt = null;
      void this.#autoRestart();
    }
  }

  async #autoRestart(): Promise<void> {
    const check = await this.check().catch(() => null);
    if (!check?.ok) {
      this.#autoFailedFor = this.#fingerprint();
      this.#hub.publish({
        type: 'notice',
        sessionId: '',
        level: 'error',
        text: 'Automatic harness restart skipped: the new code did not start. The running engine is untouched.',
      });
      return;
    }
    this.#requestRestart('auto', this.snapshot().requiresRelaunch);
  }

  /** Changes whenever the tree changed, so a failed auto-apply is not retried blindly. */
  #fingerprint(): string {
    return this.#changed.map((file) => `${file.path}:${file.area}`).join('|');
  }

  setAuto(autoApply: boolean): HarnessStatus {
    this.#settings.save({ harness: { autoApply: !!autoApply } });
    this.#autoApplyAt = null;
    void this.#publishIfChanged();
    return this.snapshot();
  }

  snooze(ms = SNOOZE_MS): HarnessStatus {
    this.#snoozedUntil = Date.now() + ms;
    this.#autoApplyAt = null;
    void this.#publishIfChanged();
    return this.snapshot();
  }

  // ---------- events ----------

  async #publishIfChanged(): Promise<void> {
    if (this.#publishing) return;
    this.#publishing = true;
    try {
      const status = this.snapshot();
      const key = JSON.stringify(status);
      if (key === this.#lastPublished) return;
      this.#lastPublished = key;
      this.#hub.publish({ type: 'harness.status', sessionId: '', status });
    } finally {
      this.#publishing = false;
    }
  }
}
