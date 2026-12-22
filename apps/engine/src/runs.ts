import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { backendDefaults, backendRunbookGenerator, type RunState, type Scope, type Settings } from '@howlness/protocol';
import { exec } from './exec.js';
import { forThisComputer } from './platform-command.js';
import { contextOfSetting } from './context-setting.js';
import { paths } from './paths.js';
import type { ScopeStore } from './scopes.js';
import type { SessionHost } from './sessions.js';
import { LocalEnvs, readManifest, RUNBOOK } from './env/localenv.js';
import {
  migrateWorkspaceRun,
  readWorkspaceRunbook,
  workspaceCheckouts,
  workspaceEnvDir,
  workspaceKey,
  workspaceStatus,
} from './env/workspace.js';

const REPORT = 'run.json';
const PROFILE = 'profile.json';
const MAX_FILE = 64 * 1024;
const STOP_TIMEOUT_MS = 20_000;
const MAX_RUNBOOK_IN_PROMPT = 8000;

interface Report {
  pids: number[];
  ports: number[];
  url: string | null;
  stopCommand: string;
  startedAt: string | null;
}

export const runDirOf = (scopeId: string) => path.join(paths.runs(), scopeId);

function readJsonSafe(file: string): Record<string, unknown> | null {
  try {
    if (fs.statSync(file).size > MAX_FILE) return null;
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    return data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const ints = (value: unknown, { min, max }: { min: number; max: number }) => (Array.isArray(value) ? value : [])
  .map(Number)
  .filter((n) => Number.isInteger(n) && n >= min && n <= max)
  .slice(0, 10);

export function cleanReport(raw: Record<string, unknown> | null): Report | null {
  if (!raw) return null;
  const pids = [...new Set(ints(raw.pids, { min: 2, max: 4_194_304 }))].filter((pid) => pid !== process.pid);
  const ports = [...new Set(ints(raw.ports, { min: 1, max: 65_535 }))];
  const url = typeof raw.url === 'string' && /^https?:\/\/[^\s]{1,300}$/i.test(raw.url.trim()) ? raw.url.trim() : null;
  const stopCommand = typeof raw.stopCommand === 'string' ? raw.stopCommand.trim().slice(0, 1000) : '';
  const startedAt = typeof raw.startedAt === 'string' && !Number.isNaN(Date.parse(raw.startedAt)) ? new Date(raw.startedAt).toISOString() : null;
  if (!pids.length && !ports.length && !stopCommand) return null;
  return { pids, ports, url, stopCommand, startedAt };
}

export function readReport(dir: string): Report | null {
  return cleanReport(readJsonSafe(path.join(dir, REPORT)));
}

export const hasProfile = (dir: string) => readJsonSafe(path.join(dir, PROFILE)) !== null;

function pidAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM';
  }
}

function portOpen(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const done = (open: boolean) => {
      socket.destroy();
      resolve(open);
    };
    socket.setTimeout(700, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

export async function appAlive(report: Report | null): Promise<boolean> {
  if (!report) return false;
  if (report.pids.some(pidAlive)) return true;
  return (await Promise.all(report.ports.map(portOpen))).some(Boolean);
}

/**
 * What a workspace run is: `env.json` (services, how to start and stop them,
 * ports and URLs) and `RUNBOOK.md`, both in the workspace environment folder.
 * The app starts and stops the services itself; the agent only writes the two
 * files, and only when there is no env.json yet or the user asks for a fresh
 * look. An older workspace's `profile.json` and `run.json` are migrated once.
 */
export function runInstruction(dir: string, scope: Pick<Scope, 'path' | 'label'>): string {
  return `This is a temporary session whose only job is to work out how the project of your working folder runs, and to describe it so the app can start and stop it. `
    + `Do not leave the app running and do not start it in the background: the app starts and stops the services itself from what you write. `
    + `Howlness reads two files from "${dir}" (create the folder if needed; you may read and write there):\n`
    + '1. env.json: the services that run on this machine. Write it as JSON: '
    + '{ "services": [{ "name": "web", "repo": "owner/name" (when the service is another repo), "port": 3000, "url": "http://localhost:3000", "health": "http://localhost:3000/health" (optional), '
    + '"start": { "command": "npm start", "cwd": null }, "stop": { "command": "...", "cwd": null } }] }. '
    + `A command's cwd is absolute or relative to "${dir}", and it must be inside "${dir}", "${scope.path}" or one of the project's worktrees. `
    + 'The app runs only what env.json says, detached, with one log per service next to it; a stop command must stop exactly that service and nothing else, on Windows in PowerShell and elsewhere in sh, and never ask anything. '
    + 'Prefer a service-level start/stop pair; a top-level "start": { "command" } is the one command that starts everything. '
    + 'Leave the URL empty for a service with no browser UI. If you could not work it out, write no env.json and say why in your reply.\n'
    + `2. RUNBOOK.md: how to set it up and run it, for a person (prerequisites, setup steps that are safe to repeat, where it listens, environment variable names only, notes). The user reads and edits it in the app before pressing Run, and you get it back on a later run, so keep it short and exact.\n`
    + 'Secrets: the project may need them (API keys, tokens, passwords). You may look for them where a developer would, but only use them safely: pass them as environment variables or git-ignored local files, never print them, never write their values into env.json or RUNBOOK.md, and never commit, stage or push a secret. '
    + 'When a secret is missing and cannot be found, ask the user.\n'
    + 'Finish with a short reply: what the services are and what the user should run.';
}

/** The body of `POST /api/scopes/:id/run`. */
export interface RunStartInput {
  /** The exact start commands the user was shown in the run dialog: env.json is refused when it now says something else. */
  confirm?: string[];
  /** What the user asked a rediscovery to look at. */
  note?: string;
}

export class RunManager {
  #scopes: ScopeStore;
  #sessions: SessionHost;
  #envs: LocalEnvs;
  #settings: () => Settings | null;

  constructor(scopes: ScopeStore, sessions: SessionHost, envs: LocalEnvs = new LocalEnvs(), settings: () => Settings | null = () => null) {
    this.#settings = settings;
    this.#scopes = scopes;
    this.#sessions = sessions;
    this.#envs = envs;
  }

  #tempSessions(scopeId: string) {
    return this.#sessions.records().filter((record) => record.scopeId === scopeId && record.kind === 'temporary' && !record.archivedAt);
  }

  /** The polled state needs the services only: links and their code scan would make every state refresh read the repo. */
  #status(scope: Scope) {
    return workspaceStatus(this.#envs, scope, { links: false });
  }

  /** The run of a workspace, read from its environment: what runs, where, and whether an agent is working it out. */
  async state(scope: Scope): Promise<RunState> {
    const status = await this.#status(scope);
    const services = status.services.filter((service) => !service.remote);
    const running = services.filter((service) => service.status === 'running' || service.status === 'unhealthy');
    const starting = services.filter((service) => service.status === 'starting');
    const temps = this.#tempSessions(scope.id);
    const working = temps.some((record) => record.state === 'running' || record.state === 'needs');
    const session = temps[0] ?? null;
    const state: RunState['state'] = running.length ? 'running'
      : starting.length || working ? 'starting'
        : !status.manifest && session ? 'exited'
          : 'stopped';
    return {
      scopeId: scope.id,
      state,
      url: running.find((service) => service.url)?.url ?? services.find((service) => service.url)?.url ?? null,
      pids: [],
      ports: [...new Set(services.map((service) => service.port).filter((port): port is number => typeof port === 'number'))],
      sessionId: session?.id ?? null,
      hasProfile: status.manifest,
    };
  }

  async list(scopeIds: string[]): Promise<RunState[]> {
    // Every state probes the workspace's ports and reads its env.json: one after the other, a state read paid the sum
    // of every workspace's probe. They are independent, so they run together and keep the order asked for.
    const scopes = scopeIds.map((id) => this.#scopes.get(id)).filter((scope): scope is Scope => !!scope);
    return Promise.all(scopes.map((scope) => this.state(scope)));
  }

  /** Run: start the services env.json describes; without an env.json, an agent works it out first. */
  async start(scope: Scope, input: RunStartInput = {}): Promise<RunState> {
    migrateWorkspaceRun(scope);
    const existing = await this.state(scope);
    if (existing.state === 'running') throw Object.assign(new Error('This project is already running.'), { status: 409 });
    if (existing.state === 'starting') throw Object.assign(new Error('This project is already starting.'), { status: 409 });
    const status = await this.#status(scope);
    if (!status.manifest) {
      if (status.error) throw Object.assign(new Error(status.error), { status: 409 });
      return this.#discover(scope, null, input.note);
    }
    if (status.error) throw Object.assign(new Error(status.error), { status: 409 });
    const services = status.services.filter((service) => !service.remote);
    if (!services.length) throw Object.assign(new Error('env.json lists no services: ask the agent to work it out again.'), { status: 409 });
    const todo = services.filter((service) => service.status !== 'running' && service.status !== 'starting');
    if (!todo.length) return this.state(scope);
    const confirmed = new Set(Array.isArray(input.confirm) ? input.confirm.filter((item): item is string => typeof item === 'string') : []);
    // The operator was shown these exact commands in the run dialog; anything else needs a fresh look.
    for (const service of todo) {
      if (!service.startCommand) {
        throw Object.assign(new Error(`${service.name} has no start command in env.json: ask the agent to work it out again.`), { status: 409 });
      }
      if (!confirmed.has(service.startCommand)) {
        throw Object.assign(new Error('env.json changed since you looked at it: reload the run dialog and review the command before starting.'), { status: 409 });
      }
    }
    for (const service of todo) {
      try {
        await this.#envs.act(workspaceKey(scope), workspaceEnvDir(scope.id), workspaceCheckouts(scope), {
          action: 'start',
          service: service.name,
          confirm: service.startCommand ?? undefined,
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        throw Object.assign(new Error(`${service.name} did not start: ${reason}`), { status: (error as { status?: number }).status ?? 409 });
      }
    }
    return this.state(scope);
  }

  /**
   * Rediscover: run the discovery agent again, with the user's current runbook
   * in its prompt, so a hand-written runbook steers it instead of being lost.
   */
  async rediscover(scope: Scope, input: RunStartInput = {}): Promise<RunState> {
    const existing = await this.state(scope);
    if (existing.state === 'running' || existing.state === 'starting') {
      throw Object.assign(new Error('Stop the project before asking the agent to work it out again.'), { status: 409 });
    }
    const current = await readWorkspaceRunbook(scope).catch(() => null);
    return this.#discover(scope, current?.exists ? current.text : null, input.note);
  }

  async #discover(scope: Scope, runbook: string | null, note?: string): Promise<RunState> {
    const dir = workspaceEnvDir(scope.id);
    fs.mkdirSync(dir, { recursive: true });
    const seen = runbook ? runbook.slice(0, MAX_RUNBOOK_IN_PROMPT) : '';
    const prompt = `Run ${scope.label} for me: work out how this project runs and describe it in ${path.join(dir, 'env.json')} and ${path.join(dir, RUNBOOK)}. `
      + (seen ? `\n\nThe user's current ${RUNBOOK} (respect it; correct only what is wrong):\n\n${seen}\n` : '')
      + (note?.trim() ? `\n\nWhat the user wants looked at again: ${note.trim().slice(0, 2000)}\n` : '')
      + `\n\n${runInstruction(dir, scope)}`;
    const settings = this.#settings();
    const backend = settings?.backend ?? 'openrouter';
    const generator = backendRunbookGenerator(settings, backend);
    const defaults = backendDefaults(settings, backend);
    // A field the generator leaves unset starts on the Defaults for new sessions value the Settings picker shows for
    // it: effort is the default effort, and model and context size are left to the session host (default model, else
    // the last used one; default context, else the last used one).
    const thinking = generator.thinking || defaults.thinking || 'medium';
    const context = contextOfSetting(generator.context, backend);
    await this.#sessions.create({
      scope,
      title: `Run ${scope.label}`,
      kind: 'temporary',
      prompt,
      presetId: 'default',
      ...(generator.model ? { model: generator.model } : {}),
      thinking,
      ...context,
      softContext: true,
    });
    return this.state(scope);
  }

  /** Stop: env.json's stop commands (or the listened-on port), then the discovery session. */
  async stop(scope: Scope): Promise<RunState> {
    const status = await this.#status(scope);
    const running = status.services.filter((service) => !service.remote
      && (service.status === 'running' || service.status === 'unhealthy' || service.status === 'starting'));
    const failures: string[] = [];
    for (const service of running) {
      try {
        await this.#envs.act(workspaceKey(scope), workspaceEnvDir(scope.id), workspaceCheckouts(scope), {
          action: 'stop',
          service: service.name,
          confirm: service.stopCommand ?? undefined,
        });
      } catch (error) {
        failures.push(`${service.name}: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    // A workspace that has not been migrated (no env.json) still stops the way the old report says.
    if (!status.manifest) await this.#legacyStop(scope);
    for (const record of this.#tempSessions(scope.id)) {
      await this.#sessions.remove(record.id);
    }
    if (failures.length) throw Object.assign(new Error(failures.join(' · ')), { status: 409 });
    return this.state(scope);
  }

  /** The pre-env model: run.json's stopCommand, then the pids and ports it recorded. */
  async #legacyStop(scope: Scope): Promise<void> {
    const dir = runDirOf(scope.id);
    const report = readReport(dir);
    if (!report) return;
    if (!await appAlive(report)) {
      fs.rmSync(path.join(dir, REPORT), { force: true });
      return;
    }
    if (report.stopCommand) {
      const here = forThisComputer(report.stopCommand);
      const [command, args] = process.platform === 'win32'
        ? ['powershell', ['-NoProfile', '-NonInteractive', '-Command', report.stopCommand]]
        : ['sh', ['-c', 'command' in here ? here.command : report.stopCommand]];
      await exec(command, args, { cwd: scope.path, timeoutMs: STOP_TIMEOUT_MS }).catch(() => undefined);
    }
    const settle = async () => {
      for (let i = 0; i < 10; i += 1) {
        if (!await appAlive(report)) return true;
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
      return false;
    };
    if (await settle()) return;
    await Promise.all(report.pids.filter(pidAlive).map((pid) => (
      process.platform === 'win32'
        ? exec('taskkill', ['/PID', String(pid), '/T', '/F']).catch(() => undefined)
        : (() => { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } return Promise.resolve(); })()
    )));
    if (!await settle()) {
      throw Object.assign(new Error('The app did not stop. Stop it by hand, then try again.'), { status: 409 });
    }
  }
}
