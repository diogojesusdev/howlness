import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { CopilotStatus, ModelInfo } from '@howlness/protocol';
import { exec } from '../exec.js';
import { ensureDir } from '../store.js';
import { paths } from '../paths.js';
import type { SettingsStore } from '../config.js';
import { AcpClient } from './acp.js';
import { copilotHome } from './resources.js';
import { CopilotSession, CopilotSessionGoneError } from './session.js';
import {
  FALLBACK_EFFORTS,
  permissionPreview,
  versionSupportsQuestions,
  type CopilotElicitationRequest,
  type CopilotEvent,
  type CopilotPermissionRequest,
} from './types.js';

/**
 * Owns the local GitHub Copilot CLI: finds it, starts the long-lived ACP server,
 * probes install/auth state, and opens one ACP session per howlness session.
 *
 * The CLI owns its own login (device flow into the OS credential store), so no
 * Copilot token ever passes through howlness.
 */
export interface CopilotHostOptions {
  settings: SettingsStore;
}

export interface CopilotOpenRequest {
  cwd: string;
  /** Resume this CLI session; omit for a new one. */
  sessionId?: string | null;
  /** Model id (`claude-sonnet-5`), or a `copilot/<id>` reference. */
  model?: string | null;
  thinking?: string | null;
  mcpServers: Array<Record<string, unknown>>;
  onEvent: (event: CopilotEvent) => void;
  onPermission: (request: CopilotPermissionRequest) => Promise<'allow_once' | 'allow_always' | 'deny'>;
  onQuestion: (request: CopilotElicitationRequest) => Promise<
    | { action: 'accept'; content: Record<string, unknown> }
    | { action: 'decline' }
    | { action: 'cancel' }
  >;
  /** The shared CLI process died; the live session must be reopened next turn. */
  onExit?: (error: Error) => void;
}

interface ResolvedCommand {
  command: string;
  args: string[];
  display: string;
  /** Test double: a script, not the real CLI. */
  fake?: boolean;
}

const PROBE_TIMEOUT_MS = 120_000;

export class CopilotHost {
  #settings: SettingsStore;
  #client: AcpClient | null = null;
  #starting: Promise<AcpClient> | null = null;
  #sessions = new Map<string, CopilotSession>();
  #sessionExits = new Map<string, (error: Error) => void>();
  #buffered = new Map<string, Record<string, unknown>[]>();
  #status: CopilotStatus | null = null;
  #statusAt = 0;
  #probing: Promise<CopilotStatus> | null = null;
  #models: ModelInfo[] = [];
  #defaultModelId: string | null = null;
  #resolved: ResolvedCommand | null = null;
  #commands: Array<{ name: string; description?: string }> = [];

  constructor(options: CopilotHostOptions) {
    this.#settings = options.settings;
  }

  cachedStatus(): CopilotStatus | null {
    return this.#status;
  }

  cachedModels(): ModelInfo[] {
    return this.#models;
  }

  commands(): Array<{ name: string; description?: string }> {
    return this.#commands;
  }

  async ready(): Promise<boolean> {
    const status = await this.status();
    return status.installed && status.signedIn;
  }

  async status(force = false): Promise<CopilotStatus> {
    if (!force && this.#status && Date.now() - this.#statusAt < 60_000) return this.#status;
    if (this.#probing) return this.#probing;
    this.#probing = this.#probe().finally(() => {
      this.#probing = null;
    });
    return this.#probing;
  }

  async listModels(): Promise<ModelInfo[]> {
    await this.status();
    return this.#models;
  }

  /** `copilot/<id>` or a bare model id → the model entry, when the catalog knows it. */
  findModel(reference: string | null | undefined): ModelInfo | null {
    if (!reference) return null;
    const id = reference.startsWith('copilot/') ? reference.slice('copilot/'.length) : reference;
    return this.#models.find((model) => model.id === id) ?? null;
  }

  /** The reference a new session starts on when the user has no preference. */
  defaultModelReference(): string | null {
    if (this.#defaultModelId) return `copilot/${this.#defaultModelId}`;
    const first = this.#models.find((model) => model.id !== 'auto') ?? this.#models[0];
    return first ? `copilot/${first.id}` : null;
  }

  async openSession(request: CopilotOpenRequest): Promise<CopilotSession> {
    const resolved = await this.#resolve();
    if (!resolved) {
      throw new Error('GitHub Copilot CLI not found. Install it (`winget install GitHub.Copilot`), or set its path in Settings.');
    }
    const client = await this.#ensureClient();
    const session = await CopilotSession.open({
      client,
      cwd: request.cwd,
      sessionId: request.sessionId ?? null,
      model: request.model ?? null,
      effort: request.thinking ?? null,
      mcpServers: request.mcpServers,
      onEvent: request.onEvent,
      onPermission: request.onPermission,
      onQuestion: request.onQuestion,
    });
    this.#sessions.set(session.id, session);
    this.#sessionExits.set(session.id, request.onExit ?? (() => undefined));
    this.#commands = session.commands();
    const buffered = this.#buffered.get(session.id);
    if (buffered) {
      this.#buffered.delete(session.id);
      session.ingestBuffered(buffered);
    }
    return session;
  }

  /** Resume-or-create: used when the engine restarted or the CLI process died. */
  async reopenSession(request: CopilotOpenRequest): Promise<CopilotSession> {
    try {
      return await this.openSession(request);
    } catch (error) {
      if (!(error instanceof CopilotSessionGoneError)) throw error;
      request.onEvent({
        type: 'notice',
        level: 'warn',
        text: 'Copilot could not resume the previous conversation; it starts a fresh one (this chat keeps its history).',
      });
      return this.openSession({ ...request, sessionId: null });
    }
  }

  async closeSession(sessionId: string): Promise<void> {
    const session = this.#sessions.get(sessionId);
    this.#sessions.delete(sessionId);
    this.#sessionExits.delete(sessionId);
    this.#buffered.delete(sessionId);
    if (session) await session.close();
  }

  /**
   * Deleting a howlness session also removes the Copilot CLI's own copy of it:
   * the state folder was created for this session by us, and leaving it behind
   * would show up in the CLI's session list forever.
   */
  async deleteSession(sessionId: string): Promise<void> {
    await this.closeSession(sessionId);
    removeSessionState(sessionId);
  }

  async dispose(): Promise<void> {
    const sessions = [...this.#sessions.values()];
    this.#sessions.clear();
    this.#sessionExits.clear();
    await Promise.allSettled(sessions.map((session) => session.close()));
    const client = this.#client;
    this.#client = null;
    if (client) await client.close();
  }

  // ---------- process ----------

  async #ensureClient(): Promise<AcpClient> {
    if (this.#client && !this.#client.closed) return this.#client;
    if (this.#starting) return this.#starting;
    this.#starting = (async () => {
      const resolved = await this.#resolve();
      if (!resolved) throw new Error('GitHub Copilot CLI not found');
      if (resolved.fake) {
        // tests spawn a script through stdin/stdout; the prompt text decides the scripted turn
      }
      const client = new AcpClient({
        command: resolved.command,
        args: resolved.args,
        onNotification: (params) => this.#onNotification(params),
        onRequest: (method, params) => this.#onRequest(method, params),
        onExit: (error) => this.#onServerExit(error),
      });
      try {
        const init = await client.request<Record<string, unknown>>(
          'initialize',
          {
            protocolVersion: 1,
            clientCapabilities: { elicitation: { form: {} } },
            clientInfo: { name: 'howlness', version: '0.1.0' },
          },
          60_000,
        );
        if (init.protocolVersion !== 1) {
          throw new Error(`unsupported ACP version ${String(init.protocolVersion)}; update the Copilot CLI`);
        }
      } catch (error) {
        await client.close();
        throw error;
      }
      this.#client = client;
      return client;
    })().finally(() => {
      this.#starting = null;
    });
    return this.#starting;
  }

  #onServerExit(error: Error): void {
    this.#client = null;
    this.#starting = null;
    for (const [sessionId, handler] of this.#sessionExits) {
      this.#sessions.delete(sessionId);
      this.#sessionExits.delete(sessionId);
      try {
        handler(error);
      } catch {
        // one bad session handler must not hide the others
      }
    }
  }

  #onNotification(params: Record<string, unknown>): void {
    const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
    if (!sessionId) return;
    const session = this.#sessions.get(sessionId);
    if (session) {
      session.ingest(params);
      return;
    }
    const list = this.#buffered.get(sessionId) ?? [];
    list.push(params);
    if (list.length > 400) list.shift();
    this.#buffered.set(sessionId, list);
  }

  async #onRequest(method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === 'session/request_permission') {
      const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
      const session = this.#sessions.get(sessionId);
      if (!session) return { outcome: { outcome: 'cancelled' } };
      return session.handlePermission(params as unknown as CopilotPermissionRequest);
    }
    if (method === 'elicitation/create') {
      const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
      const session = this.#sessions.get(sessionId);
      if (!session) return { action: 'decline' };
      return session.handleElicitation(params as unknown as CopilotElicitationRequest);
    }
    // fs/terminal are deliberately not advertised, so nothing should call them.
    throw new Error(`unsupported Copilot client request: ${method}`);
  }

  // ---------- discovery ----------

  async #probe(): Promise<CopilotStatus> {
    const resolved = await this.#resolve();
    const account = readAccount();
    const base: CopilotStatus = {
      installed: !!resolved,
      path: resolved?.display ?? null,
      version: null,
      signedIn: false,
      account: account?.login ?? null,
      host: account?.host ?? null,
      questions: false,
      error: null,
    };
    if (!resolved) {
      return this.#remember({
        ...base,
        error: 'GitHub Copilot CLI not found. Install it with `winget install GitHub.Copilot`, or set its path in Settings.',
      });
    }
    const version = await this.#version(resolved);
    const withVersion: CopilotStatus = {
      ...base,
      version,
      questions: versionSupportsQuestions(version),
    };
    try {
      const client = await this.#ensureClient();
      const cwd = path.join(paths.root(), 'copilot-probe');
      ensureDir(cwd);
      const probe = await CopilotSession.open({
        client,
        cwd,
        mcpServers: [],
        model: null,
        effort: null,
        onEvent: () => undefined,
        onPermission: async () => 'deny',
        onQuestion: async () => ({ action: 'decline' }),
      });
      const catalog = probe.catalog();
      const probeSessionId = probe.id;
      await probe.close();
      // The probe exists only to read the catalog/sign-in state; leave no
      // throwaway conversation in the user's Copilot history.
      removeSessionState(probeSessionId);
      this.#models = catalog.models;
      this.#defaultModelId = catalog.currentModelId
        ?? catalog.models.find((model) => model.id !== 'auto')?.id
        ?? catalog.models[0]?.id
        ?? null;
      const signedIn = catalog.models.length > 0;
      return this.#remember({
        ...withVersion,
        signedIn,
        questions: versionSupportsQuestions(version),
        error: signedIn
          ? null
          : 'Copilot CLI is not signed in. Run `copilot login` in a terminal, then check again.',
      });
    } catch (error) {
      return this.#remember({
        ...withVersion,
        error: messageOf(error),
      });
    }
  }

  #remember(status: CopilotStatus): CopilotStatus {
    this.#status = status;
    this.#statusAt = Date.now();
    return status;
  }

  async #version(resolved: ResolvedCommand): Promise<string | null> {
    if (resolved.fake) return process.env.HOWLNESS_COPILOT_VERSION?.trim() || '1.0.115-fake';
    const result = await exec(resolved.command, [...resolved.args, '--version'], { timeoutMs: 15_000 });
    const text = `${result.stdout}\n${result.stderr}`.trim();
    const match = text.match(/(\d+\.\d+\.\d+(?:-[\w.]+)?)/);
    return match ? match[1] : (text.split('\n')[0]?.trim().slice(0, 80) || null);
  }

  async #resolve(): Promise<ResolvedCommand | null> {
    if (this.#resolved) return this.#resolved;
    const fakeEntry = process.env.HOWLNESS_COPILOT_ACP_ENTRY?.trim();
    if (fakeEntry) {
      this.#resolved = {
        command: process.execPath,
        args: [fakeEntry],
        display: `${process.execPath} ${fakeEntry}`,
        fake: true,
      };
      return this.#resolved;
    }
    const configured = this.#settings.get().copilot?.path?.trim();
    if (configured && fs.existsSync(configured)) {
      this.#resolved = commandFor(configured);
      return this.#resolved;
    }
    const fromEnv = process.env.HOWLNESS_COPILOT_PATH?.trim();
    if (fromEnv && fs.existsSync(fromEnv)) {
      this.#resolved = commandFor(fromEnv);
      return this.#resolved;
    }
    for (const candidate of candidatePaths()) {
      if (candidate && fs.existsSync(candidate)) {
        this.#resolved = commandFor(candidate);
        return this.#resolved;
      }
    }
    const onPath = await whichCopilot();
    if (onPath) {
      this.#resolved = commandFor(onPath);
      return this.#resolved;
    }
    return null;
  }
}

function commandFor(executable: string): ResolvedCommand {
  return { command: executable, args: [], display: executable };
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

function readAccount(): { login: string; host: string } | null {
  const home = copilotHome();
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(home, 'config.json'), 'utf8')) as {
      lastLoggedInUser?: { host?: unknown; login?: unknown };
    };
    const user = parsed.lastLoggedInUser;
    if (!user || typeof user.login !== 'string' || !user.login) return null;
    return { login: user.login, host: typeof user.host === 'string' && user.host ? user.host : 'github.com' };
  } catch {
    return null;
  }
}

/** Remove our own copy of a CLI session's state folder. Never touches anything else. */
function removeSessionState(sessionId: string): void {
  // The test double does not use the real Copilot home; never touch it from tests.
  if (process.env.HOWLNESS_COPILOT_ACP_ENTRY) return;
  if (!/^[\w.-]+$/.test(sessionId)) return;
  try {
    fs.rmSync(path.join(copilotHome(), 'session-state', sessionId), { recursive: true, force: true });
  } catch {
    // a session folder we cannot remove is harmless
  }
}

/**
 * The AI credits a CLI session has spent so far, read from the usage checkpoint the
 * CLI appends to its own event log. `totalNanoAiu` is canonical: 10^9 nano-AIU is
 * one AI credit (see `copilot help billing`). Returns null when there is no log yet
 * (a session that has not run a prompt) or the file cannot be read, so the caller
 * keeps whatever figure it already had instead of writing a made-up zero.
 */
export function sessionCredits(sessionId: string | undefined | null): number | null {
  if (!sessionId || !/^[\w.-]+$/.test(sessionId)) return null;
  // The test double does not use the real Copilot home; never read the developer's.
  if (process.env.HOWLNESS_COPILOT_ACP_ENTRY) return null;
  let text: string;
  try {
    text = fs.readFileSync(path.join(copilotHome(), 'session-state', sessionId, 'events.jsonl'), 'utf8');
  } catch {
    return null;
  }
  // The file is append-only JSONL: the last checkpoint is the running total.
  let credits: number | null = null;
  for (const line of text.split('\n')) {
    if (!line.includes('"totalNanoAiu"')) continue;
    try {
      const event = JSON.parse(line) as { type?: unknown; data?: { totalNanoAiu?: unknown } };
      if (event.type !== 'session.usage_checkpoint') continue;
      const nano = event.data?.totalNanoAiu;
      if (typeof nano === 'number' && Number.isFinite(nano) && nano >= 0) credits = Math.round(nano / 1e9 * 100) / 100;
    } catch {
      // a half-written last line is expected while the CLI is still running
    }
  }
  return credits;
}

function candidatePaths(): string[] {
  const candidates: string[] = [];
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA;
    const appData = process.env.APPDATA;
    const programFiles = process.env.ProgramFiles;
    if (localAppData) {
      candidates.push(path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'copilot.exe'));
      candidates.push(...wingetCopilotPaths(localAppData));
    }
    if (appData) candidates.push(path.join(appData, 'npm', 'copilot.cmd'));
    if (programFiles) candidates.push(path.join(programFiles, 'GitHub Copilot', 'copilot.exe'));
    if (localAppData) candidates.push(path.join(localAppData, 'Programs', 'copilot', 'copilot.exe'));
  } else {
    candidates.push('/usr/local/bin/copilot', '/opt/homebrew/bin/copilot', path.join(os.homedir(), '.local', 'bin', 'copilot'));
  }
  return candidates;
}

/** WinGet installs under Packages/GitHub.Copilot_<hash>/copilot.exe (sometimes one level deeper). */
function wingetCopilotPaths(localAppData: string): string[] {
  const packages = path.join(localAppData, 'Microsoft', 'WinGet', 'Packages');
  let entries: string[] = [];
  try {
    entries = fs.readdirSync(packages);
  } catch {
    return [];
  }
  const out: string[] = [];
  for (const entry of entries.filter((name) => name.toLowerCase().startsWith('github.copilot'))) {
    const root = path.join(packages, entry);
    out.push(path.join(root, 'copilot.exe'));
    try {
      for (const child of fs.readdirSync(root)) {
        out.push(path.join(root, child, 'copilot.exe'));
      }
    } catch {
      // unreadable package folder
    }
  }
  return out;
}

async function whichCopilot(): Promise<string | null> {
  const command = process.platform === 'win32' ? 'where' : 'which';
  const result = await exec(command, ['copilot'], { timeoutMs: 10_000 });
  if (result.code !== 0) return null;
  const first = result.stdout.split(/\r?\n/).map((line) => line.trim()).find((line) => line.length > 0);
  return first && fs.existsSync(first) ? first : null;
}

/** Read the last approval preview the ACP permission request showed (for tests/diagnostics). */
export { permissionPreview, FALLBACK_EFFORTS };
