import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import type { RunState, Scope } from '@howlness/protocol';
import { exec } from './exec.js';
import { paths } from './paths.js';
import type { ScopeStore } from './scopes.js';
import type { SessionHost } from './sessions.js';
import { readJson } from './store.js';

const REPORT = 'run.json';
const PROFILE = 'profile.json';
const MAX_FILE = 64 * 1024;
const STOP_TIMEOUT_MS = 20_000;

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

export function runInstruction(dir: string): string {
  return `This is a temporary session whose only job is to run the project of your working folder and keep it running. `
    + `Howlness reads two files from "${dir}" (you can read and write there):\n`
    + '1. profile.json: what you learned about running this project, kept for later runs, which read it first. If it exists, trust it: follow its steps and only investigate what fails, then fix the profile. If it does not, work out how the project runs (README, package scripts, compose files, build files, CI) and set it up. '
    + 'Write it as JSON: { "summary", "prerequisites": [...], "setupSteps": [commands, safe to repeat], "startCommand", "workingDir", "url", "ports": [...], "envVars": [{ "name", "where": "where to get it" }] (names only, never values), "notes", "verifiedAt" }. Keep it short and exact.\n'
    + `2. run.json: write it as soon as the app is up and verified (the port answers or the log says it is ready), as JSON: { "pids": [process ids that stay alive while the app runs], "ports": [...], "url": "...", "stopCommand": "...", "startedAt": ISO time }. `
    + 'The stopCommand must be one deterministic command that stops exactly this app and nothing else, that runs from the project folder in PowerShell on Windows or sh elsewhere and never asks anything. '
    + 'Do not write run.json when the app could not be started: say why in your reply.\n'
    + `Start the app detached, so it keeps running after your turn and this session end (Windows: Start-Process -WindowStyle Hidden; elsewhere: setsid or nohup), with its output in "${path.join(dir, 'app.log')}". Do not wait for it in the foreground. `
    + 'Finish with a short reply: how it runs and where to open it.\n'
    + 'Secrets: the project may need them (API keys, tokens, passwords). You may look for them where a developer would, but only use them safely: pass them as environment variables or git-ignored local files, never print them, never write their values into profile.json or run.json, and never commit, stage or push a secret. '
    + 'When a secret is missing and cannot be found, ask the user.';
}

export class RunManager {
  #scopes: ScopeStore;
  #sessions: SessionHost;

  constructor(scopes: ScopeStore, sessions: SessionHost) {
    this.#scopes = scopes;
    this.#sessions = sessions;
  }

  #tempSessions(scopeId: string) {
    return this.#sessions.records().filter((record) => record.scopeId === scopeId && record.kind === 'temporary' && !record.archivedAt);
  }

  async state(scope: Scope): Promise<RunState> {
    const dir = runDirOf(scope.id);
    const report = readReport(dir);
    const alive = await appAlive(report);
    const temps = this.#tempSessions(scope.id);
    const working = temps.some((record) => record.state === 'running' || record.state === 'needs');
    const session = temps[0] ?? null;
    const state: RunState['state'] = alive ? 'running' : working ? 'starting' : session ? 'exited' : 'stopped';
    return {
      scopeId: scope.id,
      state,
      url: report?.url ?? null,
      pids: report?.pids ?? [],
      ports: report?.ports ?? [],
      sessionId: session?.id ?? null,
      hasProfile: hasProfile(dir),
    };
  }

  async list(scopeIds: string[]): Promise<RunState[]> {
    const states: RunState[] = [];
    for (const id of scopeIds) {
      const scope = this.#scopes.get(id);
      if (scope) states.push(await this.state(scope));
    }
    return states;
  }

  async start(scope: Scope): Promise<RunState> {
    const existing = await this.state(scope);
    if (existing.state === 'running' || existing.state === 'starting') {
      throw Object.assign(new Error('This project is already running or starting.'), { status: 409 });
    }
    const dir = runDirOf(scope.id);
    fs.mkdirSync(dir, { recursive: true });
    const profile = hasProfile(dir);
    const prompt = `Run ${scope.label} for me and keep it running. `
      + (profile ? 'Follow the notes you saved in profile.json last time, fixing only what fails. ' : 'Work out how to set it up and start it. ')
      + `\n\n${runInstruction(dir)}`;
    await this.#sessions.create({
      scope,
      title: `Run ${scope.label}`,
      kind: 'temporary',
      prompt,
      presetId: 'default',
    });
    return this.state(scope);
  }

  async stop(scope: Scope): Promise<RunState> {
    const dir = runDirOf(scope.id);
    const report = readReport(dir);
    if (report && await appAlive(report)) {
      if (report.stopCommand) {
        const [command, args] = process.platform === 'win32'
          ? ['powershell', ['-NoProfile', '-NonInteractive', '-Command', report.stopCommand]]
          : ['sh', ['-c', report.stopCommand]];
        await exec(command, args, { cwd: scope.path, timeoutMs: STOP_TIMEOUT_MS }).catch(() => undefined);
      }
      const settle = async () => {
        for (let i = 0; i < 10; i += 1) {
          if (!await appAlive(report)) return true;
          await new Promise((resolve) => setTimeout(resolve, 300));
        }
        return false;
      };
      if (!await settle()) {
        await Promise.all(report.pids.filter(pidAlive).map((pid) => (
          process.platform === 'win32'
            ? exec('taskkill', ['/PID', String(pid), '/T', '/F']).catch(() => undefined)
            : (() => { try { process.kill(pid, 'SIGTERM'); } catch { /* gone */ } return Promise.resolve(); })()
        )));
        if (!await settle()) {
          throw Object.assign(new Error('The app did not stop. Stop it by hand, then try again.'), { status: 409 });
        }
      }
    } else if (report) {
      fs.rmSync(path.join(dir, REPORT), { force: true });
    }
    for (const record of this.#tempSessions(scope.id)) {
      await this.#sessions.remove(record.id);
    }
    return this.state(scope);
  }
}
