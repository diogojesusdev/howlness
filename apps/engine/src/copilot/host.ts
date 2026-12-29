import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fusionTier, type FusionTier, type ContextTier, type CopilotStatus, type ModelInfo } from '@howlness/protocol';
import { buildCommand, pickBinary, resolveExecutable } from '../command.js';
import { exec, type ExecOptions, type ExecResult } from '../exec.js';
import { ensureDir } from '../store.js';
import { paths } from '../paths.js';
import type { SettingsStore } from '../config.js';
import { AcpClient } from './acp.js';
import { McpGateway, type CliServer } from './lazy-mcp.js';
import { copilotHome } from './resources.js';
import { CopilotSession, CopilotSessionGoneError } from './session.js';
import {
  FALLBACK_EFFORTS,
  contextSizesFromConfig,
  effortsFromConfig,
  permissionPreview,
  versionSupportsQuestions,
  versionSupportsFusionTier,
  type CopilotElicitationRequest,
  type CopilotEvent,
  type CopilotPermissionRequest,
} from './types.js';

/** Prefer Fusion when available, retaining the older CLI fallback order. */
export function defaultCopilotModel(models: ReadonlyArray<{ id: string }>, cliCurrent: string | null): string | null {
  if (models.some((model) => model.id === 'fusion')) return 'copilot/fusion';
  const preferred = models.find((model) => /sonnet-5[.-]5(?!\d)/i.test(model.id));
  if (preferred) return `copilot/${preferred.id}`;
  if (cliCurrent) return `copilot/${cliCurrent}`;
  const first = models.find((model) => model.id !== 'auto') ?? models[0];
  return first ? `copilot/${first.id}` : null;
}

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
  contextTier?: ContextTier | null;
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

/**
 * The CLI's own sub-agent tools, off for every session (ADR-0085): sub-agents are howlness's own child sessions, started
 * with the engine's MCP `task` tool, so the user can list, stop and write to them. The CLI's built-in `task` runs them
 * in a way howlness cannot see.
 */
export const OWN_SUBAGENT_ARGS = ['--excluded-tools', 'task', 'read_agent', 'write_agent', 'list_agents'];

/** The shared CLI process was restarted on purpose (MCP servers switched on, another CLI path), not a crash. */
export class CopilotRestartError extends Error {
  constructor(reason = 'to load the MCP servers switched on') {
    super(`the Copilot CLI restarted ${reason}`);
    this.name = 'CopilotRestartError';
  }
}

/** A path as typed or pasted into a field: trimmed, without the quotes Explorer's "Copy as path" adds. */
export function cleanCliPath(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/^(["'])(.*)\1$/, '$2').trim();
}

/** Why a path the user set cannot be used, or null when it can. */
export function configuredPathProblem(
  configured: string,
  platform: NodeJS.Platform = process.platform,
  exists: (candidate: string) => boolean = fs.existsSync,
): string | null {
  if (resolveExecutable(configured, platform, exists)) return null;
  if (!exists(configured)) return `The CLI path you set does not exist: ${configured}. Fix it, or clear the field to find Copilot automatically.`;
  return `The CLI path you set cannot be started: ${configured} has no copilot.exe or copilot.cmd next to it. Point it at copilot.exe or copilot.cmd.`;
}

/**
 * From `copilot mcp list --json`: the user's and plugins' servers that are switched on but defined `"disabled": true`,
 * as definitions that start (`${VAR}` in the command, arguments and folder resolved from the entry's own environment).
 */
export function mcpOverrideServers(text: string, skip: ReadonlySet<string> = new Set()): Record<string, Record<string, unknown>> {
  const start = text.indexOf('{');
  if (start < 0) return {};
  let parsed: { mcpServers?: Record<string, Record<string, unknown>> };
  try {
    parsed = JSON.parse(text.slice(start)) as typeof parsed;
  } catch {
    return {};
  }
  const out: Record<string, Record<string, unknown>> = {};
  for (const [name, entry] of Object.entries(parsed.mcpServers ?? {})) {
    if (!entry || typeof entry !== 'object' || entry.disabled !== true || entry.enabled === false) continue;
    if (entry.source !== 'plugin' && entry.source !== 'user') continue;
    if (skip.has(name)) continue;
    const env = entry.env && typeof entry.env === 'object' ? entry.env as Record<string, unknown> : {};
    const expand = (value: unknown): unknown => typeof value === 'string'
      ? value.replace(/\$\{([A-Za-z0-9_]+)\}/g, (match, key: string) => {
        const hit = env[key] ?? process.env[key];
        return typeof hit === 'string' ? hit : match;
      })
      : value;
    const server: Record<string, unknown> = {};
    for (const field of ['type', 'command', 'url', 'headers', 'env', 'tools', 'timeout'] as const) {
      if (entry[field] !== undefined) server[field] = expand(entry[field]);
    }
    if (Array.isArray(entry.args)) server.args = entry.args.map(expand);
    if (entry.cwd !== undefined) server.cwd = expand(entry.cwd);
    // `mcp list` leaves the transport out for a local server; the extra config needs it.
    server.type ??= typeof entry.url === 'string' ? 'http' : 'stdio';
    server.disabled = false;
    out[name] = server;
  }
  return out;
}

export class CopilotHost {
  #settings: SettingsStore;
  #clients = new Map<FusionTier, { client: AcpClient; key: string; override: string; tier?: FusionTier }>();
  #starting = new Map<FusionTier, Promise<AcpClient>>();
  #buffered = new WeakMap<AcpClient, Map<string, Record<string, unknown>[]>>();
  #sessions = new Map<string, CopilotSession>();
  #sessionExits = new Map<string, (error: Error) => void>();
  #status: CopilotStatus | null = null;
  #statusAt = 0;
  #statusListeners: Array<(status: CopilotStatus) => void> = [];
  #probing: Promise<CopilotStatus> | null = null;
  #probingKey = '';
  #models: ModelInfo[] = [];
  /** Context tier sizes read from the CLI per model id; `{}` is a model with no tier choice. */
  #sizes = new Map<string, Partial<Record<ContextTier, number>>>();
  #sizesVersion: string | null = null;
  #efforts = new Map<string, string[]>();
  #defaultModelId: string | null = null;
  #resolved: ResolvedCommand | null = null;
  /** What `#resolved` and the running process were chosen for (the configured path and the env override). */
  #resolvedKey = '';
  #pathProblem: string | null = null;
  #commands: Array<{ name: string; description?: string }> = [];
  #restarting: Promise<void> | null = null;
  #gateway: McpGateway | null = null;

  constructor(options: CopilotHostOptions) {
    this.#settings = options.settings;
  }

  /** The CLI's large MCP servers, reached on demand through the engine (ADR-0061). */
  gateway(): McpGateway {
    this.#gateway ??= new McpGateway({
      cacheFile: path.join(paths.root(), 'copilot-mcp-tools.json'),
      choicesFile: path.join(paths.root(), 'copilot-mcp-exposure.json'),
    });
    return this.#gateway;
  }

  cachedStatus(): CopilotStatus | null {
    return this.#status;
  }

  /** Called each time a probe has read the CLI's status (installed, signed in, host), so a reader need not wait for a request. */
  onStatus(listener: (status: CopilotStatus) => void): void {
    this.#statusListeners.push(listener);
  }

  cachedModels(): ModelInfo[] {
    return this.#models;
  }

  commands(): Array<{ name: string; description?: string }> {
    return this.#commands;
  }

  /**
   * Whether sessions can start. A status that was good answers at once and is checked again in the background once
   * stale: the check (`copilot --version` and a throwaway session) took seconds off every new session.
   */
  async ready(): Promise<boolean> {
    const cached = this.#status;
    if (cached?.installed && cached.signedIn) {
      if (Date.now() - this.#statusAt >= 60_000) void this.status().catch(() => undefined);
      return true;
    }
    const status = await this.status();
    return status.installed && status.signedIn;
  }

  async status(force = false): Promise<CopilotStatus> {
    if (!force && this.#status && Date.now() - this.#statusAt < 60_000) return this.#status;
    // A probe started for another CLI path would answer for the wrong binary.
    if (this.#probing && this.#probingKey === this.#pathKey()) return this.#probing;
    this.#probingKey = this.#pathKey();
    const probing = this.#probe().finally(() => {
      if (this.#probing === probing) this.#probing = null;
    });
    this.#probing = probing;
    return probing;
  }

  async listModels(): Promise<ModelInfo[]> {
    await this.status();
    return this.#models;
  }

  /** `copilot/<id>` or a bare model id → the model entry, when the catalog knows it. */
  findModel(reference: string | null | undefined): ModelInfo | null {
    if (!reference) return null;
    const id = reference.startsWith('copilot/') ? reference.slice('copilot/'.length) : reference;
    return this.#models.find((model) => model.id === id)
      ?? this.#models.find((model) => (id === 'auto' && model.id === 'fusion') || (id === 'fusion' && model.id === 'auto'))
      ?? null;
  }

  defaultModelReference(): string | null {
    return defaultCopilotModel(this.#models, this.#defaultModelId);
  }

  /** Run a one-off CLI command (`skill list`, `mcp disable x`, ...). Null when the CLI is not installed. */
  async runCli(args: string[], cwd?: string, timeoutMs = 30_000): Promise<ExecResult | null> {
    const resolved = await this.#resolve();
    if (!resolved) return null;
    return runResolved(resolved, args, { cwd, timeoutMs });
  }

  async openSession(request: CopilotOpenRequest): Promise<CopilotSession> {
    const resolved = await this.#resolve();
    if (!resolved) {
      throw new Error('GitHub Copilot CLI not found. Install it (`winget install GitHub.Copilot`), or set its path in Settings.');
    }
    if (!this.#status) await this.status();
    const model = this.findModel(request.model)?.id ?? request.model?.replace(/^copilot\//, '') ?? null;
    const tier = versionSupportsFusionTier(this.#status?.version ?? null)
      ? model === 'fusion' ? fusionTier(request.thinking) : 'high'
      : undefined;
    const client = await this.#ensureClient(tier);
    const session = await CopilotSession.open({
      client,
      fusionTier: tier,
      cwd: request.cwd,
      sessionId: request.sessionId ?? null,
      model,
      effort: request.thinking ?? null,
      contextTier: request.contextTier ?? null,
      mcpServers: request.mcpServers,
      onEvent: request.onEvent,
      onPermission: request.onPermission,
      onQuestion: request.onQuestion,
    });
    this.#sessions.set(session.id, session);
    this.#sessionExits.set(session.id, request.onExit ?? (() => undefined));
    this.#commands = session.commands();
    const buffered = this.#buffered.get(client)?.get(session.id);
    if (buffered) {
      this.#buffered.get(client)?.delete(session.id);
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
    if (session) this.#buffered.get(session.client)?.delete(sessionId);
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
    await Promise.allSettled(this.#starting.values());
    const clients = [...this.#clients.values()];
    this.#clients.clear();
    this.#gateway?.dispose();
    await Promise.allSettled(clients.map(({ client }) => client.close()));
  }

  // ---------- process ----------

  async #ensureClient(tier?: FusionTier): Promise<AcpClient> {
    const slot = tier ?? 'high';
    const key = this.#pathKey();
    const running = this.#clients.get(slot);
    if (running && !running.client.closed && running.key === key && running.tier === tier) return running.client;
    const pending = this.#starting.get(slot);
    if (pending) {
      await pending;
      return this.#ensureClient(tier);
    }
    const starting = (async () => {
      if (running && !running.client.closed) {
        if ([...this.#sessions.values()].some((session) => session.client === running.client && session.running)) {
          throw new Error('Wait for the running Copilot turn to finish before changing CLI versions.');
        }
        this.#onServerExit(running.client, new CopilotRestartError('because the CLI path or version changed'));
        await running.client.close();
      }
      const resolved = await this.#resolve();
      if (!resolved) throw new Error('GitHub Copilot CLI not found');
      const launch = resolved.fake ? null : await this.#mcpLaunch();
      const args = launch ? [...resolved.args, ...launch.args, ...OWN_SUBAGENT_ARGS] : [...resolved.args];
      if (tier) args.push('--model', 'fusion', '--fusion-tier', tier);
      const client: AcpClient = new AcpClient({
        command: resolved.command,
        args,
        onNotification: (params) => this.#onNotification(client, params),
        onRequest: (method, params) => this.#onRequest(client, method, params),
        onExit: (error) => this.#onServerExit(client, error),
      });
      try {
        const init = await client.request<Record<string, unknown>>(
          'initialize',
          {
            protocolVersion: 1,
            clientCapabilities: {
              elicitation: { form: {} },
              // howlness is user-driven; without this the CLI treats unknown clients as automation.
              _meta: { 'github.com/copilot': { interactive: true } },
            },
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
      this.#clients.set(slot, { client, key, override: launch?.key ?? '', tier });
      this.gateway().launched(launch?.deferred ?? []);
      if (launch) this.#discoverLater();
      return client;
    })().finally(() => {
      this.#starting.delete(slot);
    });
    this.#starting.set(slot, starting);
    return starting;
  }

  #onServerExit(client: AcpClient, error: Error): void {
    for (const [slot, entry] of this.#clients) if (entry.client === client) this.#clients.delete(slot);
    for (const [sessionId, handler] of this.#sessionExits) {
      if (this.#sessions.get(sessionId)?.client !== client) continue;
      this.#sessions.delete(sessionId);
      this.#sessionExits.delete(sessionId);
      try {
        handler(error);
      } catch {
        // one bad session handler must not hide the others
      }
    }
  }

  /**
   * The servers to start that the CLI on its own would not: switched on in the CLI (`copilot mcp enable`), but defined
   * with `"disabled": true` (a plugin shipping them off). The CLI lists such a server as enabled and still never starts
   * it, and neither its switch nor `--enable-mcp-server` changes that; a definition passed with
   * `--additional-mcp-config` does. The file holds resolved commands and environment (tokens included), so it lives in
   * howlness's data folder and is never logged.
   */
  async #mcpLaunch(): Promise<{ args: string[]; key: string; deferred: CliServer[] }> {
    const file = path.join(paths.root(), 'copilot-mcp-override.json');
    let listed = '';
    try {
      const result = await this.runCli(['mcp', 'list', '--json'], os.homedir(), 20_000);
      if (result && result.code === 0) listed = result.stdout;
    } catch {
      listed = '';
    }
    // The large servers the engine reaches on demand (ADR-0061) are kept out of the CLI.
    const deferred = this.gateway().planCli(listed);
    const names = deferred.map((server) => server.name).sort();
    const servers = mcpOverrideServers(listed, new Set(names));
    const args = names.flatMap((name) => ['--disable-mcp-server', name]);
    if (Object.keys(servers).length === 0) {
      fs.rmSync(file, { force: true });
      return { args, key: args.join('\n'), deferred };
    }
    const content = `${JSON.stringify({ mcpServers: servers }, null, 2)}\n`;
    ensureDir(path.dirname(file));
    fs.writeFileSync(file, content, { mode: 0o600 });
    return { args: [...args, '--additional-mcp-config', `@${file}`], key: `${args.join('\n')}\n${content}`, deferred };
  }

  /** Read the tool lists of servers seen for the first time; restart the CLI without the ones that turned out large. */
  #discoverLater(): void {
    void this.gateway().discoverCli()
      .then((changed) => (changed ? this.refreshMcpOverride() : undefined))
      .catch(() => undefined);
  }

  /**
   * After a server's switch changed in the CLI: when the set of overridden servers differs from the one the running
   * process loaded, restart it once no turn is running (the CLI reads that file only at start). Sessions reopen on
   * their next message.
   */
  async refreshMcpOverride(): Promise<void> {
    if (this.#restarting) return this.#restarting;
    this.#restarting = (async () => {
      if (!this.#clients.size) return;
      const resolved = await this.#resolve();
      if (!resolved || resolved.fake) return;
      const next = await this.#mcpLaunch();
      this.#discoverLater();
      if ([...this.#clients.values()].every((entry) => entry.override === next.key)) return;
      // Wait out running turns (a question to the user keeps a turn running); give up after an hour.
      for (let tries = 0; tries < 60 && [...this.#sessions.values()].some((session) => session.running); tries += 1) {
        await Promise.all([...this.#sessions.values()].map((session) => session.whenIdle(60_000)));
      }
      if ([...this.#sessions.values()].some((session) => session.running)) return;
      const stale = [...this.#clients.values()].filter((entry) => entry.override !== next.key);
      await Promise.all(stale.map(({ client }) => {
        this.#onServerExit(client, new CopilotRestartError());
        return client.close();
      }));
    })().finally(() => {
      this.#restarting = null;
    });
    return this.#restarting;
  }

  #onNotification(client: AcpClient, params: Record<string, unknown>): void {
    const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
    if (!sessionId) return;
    const session = this.#sessions.get(sessionId);
    if (session?.client === client) {
      session.ingest(params);
      return;
    }
    const buffer = this.#buffered.get(client) ?? new Map<string, Record<string, unknown>[]>();
    this.#buffered.set(client, buffer);
    const list = buffer.get(sessionId) ?? [];
    list.push(params);
    if (list.length > 400) list.shift();
    buffer.set(sessionId, list);
  }

  async #onRequest(client: AcpClient, method: string, params: Record<string, unknown>): Promise<unknown> {
    if (method === 'session/request_permission') {
      const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
      const session = this.#sessions.get(sessionId);
      if (session?.client !== client) return { outcome: { outcome: 'cancelled' } };
      return session.handlePermission(params as unknown as CopilotPermissionRequest);
    }
    if (method === 'elicitation/create') {
      const sessionId = typeof params.sessionId === 'string' ? params.sessionId : '';
      const session = this.#sessions.get(sessionId);
      if (session?.client !== client) return { action: 'decline' };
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
      pathProblem: this.#pathProblem,
    };
    if (!resolved) {
      return this.#remember({
        ...base,
        error: this.#pathProblem
          ?? 'Copilot CLI not found. Install it (`winget install GitHub.Copilot`), or enter the path to copilot.exe below.',
      });
    }
    const version = await this.#version(resolved);
    const withVersion: CopilotStatus = {
      ...base,
      version,
      questions: versionSupportsQuestions(version),
    };
    try {
      const tier = versionSupportsFusionTier(version) ? 'high' : undefined;
      const client = await this.#ensureClient(tier);
      const cwd = path.join(paths.root(), 'copilot-probe');
      ensureDir(cwd);
      const probe = await CopilotSession.open({
        client,
        fusionTier: tier,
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
      const models = await this.#withContextSizes(probe, catalog.models, version);
      await probe.close();
      this.#buffered.get(client)?.delete(probe.id);
      // The probe exists only to read the catalog/sign-in state; leave no
      // throwaway conversation in the user's Copilot history.
      removeSessionState(probeSessionId);
      this.#models = models;
      if (models.some((model) => model.id === 'fusion')) this.#migrateAuto('copilot/auto', 'copilot/fusion');
      else if (models.some((model) => model.id === 'auto')) this.#migrateAuto('copilot/fusion', 'copilot/auto');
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
        error: explainCopilotFailure(error, resolved.fake ? null : resolved.display),
      });
    }
  }

  /**
   * The CLI names each model's context tiers with their size ("200K", "936K") but only once that model is selected, so
   * the catalog alone has none. The probe session selects each model it has not seen yet (no prompt is sent, so nothing
   * is billed) and keeps what it reads for the life of the engine, per CLI version. The first failure stops the sweep;
   * the models left are tried on the next probe.
   */
  async #withContextSizes(probe: CopilotSession, models: ModelInfo[], version: string | null): Promise<ModelInfo[]> {
    if (this.#sizesVersion !== version) {
      this.#sizes.clear();
      this.#sizesVersion = version;
      this.#efforts.clear();
    }
    for (const model of models) {
      if (this.#sizes.has(model.id)) continue;
      try {
        await probe.setModel(model.id);
      } catch {
        break;
      }
      if (probe.currentModelId() === model.id) {
        this.#sizes.set(model.id, contextSizesFromConfig(probe.configOptions()));
        if (probe.fusionTier && model.id !== 'fusion') this.#efforts.set(model.id, effortsFromConfig(probe.configOptions()));
      }
    }
    return models.map((model) => {
      const sizes = this.#sizes.get(model.id);
      const levels = this.#efforts.get(model.id);
      if (levels) model = { ...model, reasoning: levels.length > 0, thinkingLevels: levels };
      return sizes ? { ...model, contextWindow: sizes.default ?? model.contextWindow, contextSizes: sizes } : model;
    });
  }

  /** Keep defaults and allowlists usable across CLI upgrades and downgrades. */
  #migrateAuto(from: string, to: string): void {
    const settings = this.#settings.get();
    const defaults = settings.defaults?.copilot;
    const last = settings.lastUsed?.copilot;
    const allowed = settings.allowedModels?.copilot;
    const patch = {
      ...(settings.defaultModel === from ? { defaultModel: to } : {}),
      ...(defaults?.model === from ? { defaults: { copilot: { ...defaults, model: to } } } : {}),
      ...(last?.model === from ? { lastUsed: { copilot: { ...last, model: to } } } : {}),
      ...(allowed?.includes(from) ? { allowedModels: { copilot: [...new Set(allowed.map((ref) => ref === from ? to : ref))] } } : {}),
    };
    if (Object.keys(patch).length) this.#settings.save(patch);
  }

  #remember(status: CopilotStatus): CopilotStatus {
    this.#status = status;
    this.#statusAt = Date.now();
    for (const listener of this.#statusListeners) {
      try {
        listener(status);
      } catch (error) {
        console.error('[copilot] status listener failed', error);
      }
    }
    return status;
  }

  async #version(resolved: ResolvedCommand): Promise<string | null> {
    if (resolved.fake) return process.env.HOWLNESS_COPILOT_VERSION?.trim() || '1.0.115-fake';
    const result = await runResolved(resolved, ['--version'], { timeoutMs: 15_000 });
    return copilotVersion(result);
  }

  /** The inputs that decide which binary runs: a change to either needs a new resolution and a new process. */
  #pathKey(): string {
    return JSON.stringify([cleanCliPath(this.#settings.get().copilot?.path), cleanCliPath(process.env.HOWLNESS_COPILOT_PATH)]);
  }

  async #resolve(): Promise<ResolvedCommand | null> {
    const key = this.#pathKey();
    if (this.#resolved && this.#resolvedKey === key && (this.#resolved.fake || fs.existsSync(this.#resolved.command))) return this.#resolved;
    this.#resolved = null;
    this.#pathProblem = null;
    const fakeEntry = process.env.HOWLNESS_COPILOT_ACP_ENTRY?.trim();
    if (fakeEntry) {
      return this.#keepResolved(key, {
        command: process.execPath,
        args: [fakeEntry],
        display: `${process.execPath} ${fakeEntry}`,
        fake: true,
      });
    }
    // A path the user set is never replaced silently by another binary: if it is unusable, say so.
    const configured = cleanCliPath(this.#settings.get().copilot?.path);
    if (configured) {
      const executable = resolveExecutable(configured);
      if (!executable) {
        this.#pathProblem = configuredPathProblem(configured);
        return null;
      }
      return this.#keepResolved(key, commandFor(executable));
    }
    const candidates = [cleanCliPath(process.env.HOWLNESS_COPILOT_PATH), ...candidatePaths()];
    for (const candidate of candidates) {
      const executable = candidate ? resolveExecutable(candidate) : null;
      if (executable) return this.#keepResolved(key, commandFor(executable));
    }
    const onPath = await whichCopilot();
    return onPath ? this.#keepResolved(key, commandFor(onPath)) : null;
  }

  #keepResolved(key: string, resolved: ResolvedCommand): ResolvedCommand {
    this.#resolved = resolved;
    this.#resolvedKey = key;
    return resolved;
  }
}

/** The version a `copilot --version` run printed; null when it failed (its error text is not a version). */
export function copilotVersion(result: ExecResult): string | null {
  if (result.code !== 0 || result.killed) return null;
  return /(\d+\.\d+\.\d+(?:-\w+(?:\.\w+)*)?)/.exec(`${result.stdout}\n${result.stderr}`)?.[1] ?? null;
}

/** Runs the resolved CLI with `args`; a `.cmd` shim goes through cmd.exe. */
function runResolved(resolved: ResolvedCommand, args: string[], options: ExecOptions): Promise<ExecResult> {
  const built = buildCommand(resolved.command, [...resolved.args, ...args]);
  return exec(built.command, built.args, { ...options, windowsVerbatimArguments: built.verbatim || undefined });
}

function commandFor(executable: string): ResolvedCommand {
  return { command: executable, args: [], display: executable };
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

/**
 * One plain sentence for why the Copilot CLI could not be used: what was found, what went wrong and what to do.
 * `executable` is where the CLI was found (null for the test double).
 */
export function explainCopilotFailure(error: unknown, executable: string | null): string {
  const raw = messageOf(error);
  const lines = raw.replace(/\u001b\[[0-9;]*m/g, '').split('\n').map((line) => line.trim()).filter(Boolean);
  const where = executable ? ` at ${executable}` : '';
  const launch = /\b(ENOENT|EINVAL|EACCES|EPERM)\b/.exec(raw)?.[1];
  if (launch) {
    return `Found the Copilot CLI${where}, but it could not be started (${launch}). Enter the path to copilot.exe or copilot.cmd below.`;
  }
  const exit = /exited with code (-?\d+)/.exec(raw)?.[1];
  if (exit !== undefined) {
    const detail = lines.slice(1).at(-1);
    return `The Copilot CLI${where} stopped right after starting (exit code ${exit}).${detail ? ` It said: ${detail.slice(0, 200)}` : ''} Run \`copilot\` in a terminal to see why.`;
  }
  if (/did not answer/.test(raw)) {
    return `The Copilot CLI${where} started but did not answer in time. Check again; if it keeps happening, run \`copilot\` in a terminal to see why.`;
  }
  if (/unsupported ACP version/.test(raw)) return 'This Copilot CLI is too old for howlness. Update it (`copilot update` or `winget upgrade GitHub.Copilot`).';
  return `The Copilot CLI${where} could not be used: ${(lines[0] ?? 'unknown error').slice(0, 200)}`;
}

function readAccount(): { login: string; host: string } | null {
  const home = copilotHome();
  try {
    // The CLI writes `//` comment lines above the JSON; a strict parse would fail on them.
    const text = fs.readFileSync(path.join(home, 'config.json'), 'utf8').replace(/^\uFEFF/, '').replace(/^[ \t]*\/\/.*$/gm, '');
    const parsed = JSON.parse(text) as {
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

/** The runnable path `where`/`which copilot` lists: an .exe, then a .cmd shim; the extensionless npm shim becomes its sibling. */
export function pickWhichResult(
  stdout: string,
  platform: NodeJS.Platform = process.platform,
  exists: (candidate: string) => boolean = fs.existsSync,
): string | null {
  const lines = stdout.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const picked = pickBinary(lines, platform);
  if (picked && exists(picked)) return picked;
  for (const line of lines) {
    const executable = resolveExecutable(line, platform, exists);
    if (executable) return executable;
  }
  return null;
}

async function whichCopilot(): Promise<string | null> {
  const command = process.platform === 'win32' ? 'where' : 'which';
  const result = await exec(command, ['copilot'], { timeoutMs: 10_000 });
  return result.code === 0 ? pickWhichResult(result.stdout) : null;
}

/** Read the last approval preview the ACP permission request showed (for tests/diagnostics). */
export { permissionPreview, FALLBACK_EFFORTS };
