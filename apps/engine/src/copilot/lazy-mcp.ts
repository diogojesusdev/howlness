import { spawn, type ChildProcess } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { buildCommand, resolveExecutable } from '../command.js';
import { ensureDir } from '../store.js';
import type { ToolImageBlock } from '../tool-images.js';

/**
 * The search-and-call gateway for Copilot sessions (ADR-0061). Every tool schema of every MCP server the Copilot CLI
 * loads is sent with every model call; a large server (Jira and Confluence: ~100 tools) costs tens of thousands of
 * input tokens per call. A server the gateway takes is switched off in the CLI and reached through two of the engine's
 * own MCP tools instead: `mcp_find_tools` (search the server's tools, get their schemas) and `mcp_call_tool`.
 *
 * Only servers the engine can start or reach itself can be taken: local (stdio) servers, and HTTP servers whose
 * login is in fixed headers. OAuth servers and the CLI's built-in ones stay with the CLI.
 *
 * No PI import here: the Copilot-only edition has no PI packages.
 */

export type GatewayTransport =
  | { type: 'stdio'; command: string; args: string[]; env: Record<string, string>; cwd?: string }
  | { type: 'http'; url: string; headers: Record<string, string> };

export interface GatewayServer {
  name: string;
  /** `cli`: from `copilot mcp list`; `howlness`: one of the user's own servers set to load on demand. */
  origin: 'cli' | 'howlness';
  transport: GatewayTransport;
  /** Tool names the server may expose; null for all of them. */
  allow: string[] | null;
  /** Tools the user switched off. */
  hidden?: string[];
}

/** The tools of a server the agent may see and call. */
export function visibleTools(server: GatewayServer, tools: GatewayTool[]): GatewayTool[] {
  const hidden = new Set((server.hidden ?? []).map((name) => name.toLowerCase()));
  return tools.filter((tool) => (!server.allow || server.allow.includes(tool.name)) && !hidden.has(tool.name.toLowerCase()));
}

export interface GatewayTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export type Exposure = 'direct' | 'deferred';

/** A server with more tools than this is loaded on demand unless the user chose otherwise. */
export const LAZY_TOOL_THRESHOLD = 20;

const IDLE_MS = 10 * 60_000;
const START_TIMEOUT_MS = 120_000;
const LIST_TIMEOUT_MS = 60_000;
const CALL_TIMEOUT_MS = 10 * 60_000;

// ---------- the CLI's servers ----------

export interface CliServer extends GatewayServer {
  /** Defined `"disabled": true` but switched on: started through the override file, not the CLI's own config. */
  overridden: boolean;
}

const isSelfReference = (key: string, value: string): boolean => value === `$${key}` || value === `\${${key}}`;

/** A `${VAR}` or a whole-value `$VAR` left in a string: a variable nobody set. */
const hasPlaceholder = (value: string): boolean => /\$\{[A-Za-z0-9_]+\}/.test(value) || /^\$[A-Za-z_][A-Za-z0-9_]*$/.test(value);

/** `$VAR`, `${VAR}` in one value, from the entry's own environment first. */
function expander(own: Record<string, unknown>) {
  const lookup = (key: string): string | undefined => {
    const mine = own[key];
    // `KEY: "$KEY"` passes the inherited variable on: it is no value of its own.
    const value = typeof mine === 'string' && !isSelfReference(key, mine) ? mine : process.env[key];
    return typeof value === 'string' ? value : undefined;
  };
  return (value: string): string => value
    .replace(/\$\{([A-Za-z0-9_]+)\}/g, (match, key: string) => lookup(key) ?? match)
    .replace(/^\$([A-Za-z_][A-Za-z0-9_]*)$/, (match, key: string) => lookup(key) ?? match);
}

const stringRecord = (value: unknown): Record<string, string> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
};

const allowList = (tools: unknown): string[] | null => {
  if (!Array.isArray(tools)) return null;
  const names = tools.filter((tool): tool is string => typeof tool === 'string');
  return names.includes('*') ? null : names;
};

/**
 * From `copilot mcp list --json`: the servers the CLI starts (switched on) that the engine could run itself, with
 * their commands, arguments, folder and environment resolved. Built-in servers and HTTP servers without fixed
 * headers (OAuth, the CLI's own login) are left out: only the CLI can reach them.
 */
export function proxyableCliServers(text: string): CliServer[] {
  const start = text.indexOf('{');
  if (start < 0) return [];
  let parsed: { mcpServers?: Record<string, Record<string, unknown>> };
  try {
    parsed = JSON.parse(text.slice(start)) as typeof parsed;
  } catch {
    return [];
  }
  const out: CliServer[] = [];
  for (const [name, entry] of Object.entries(parsed.mcpServers ?? {})) {
    if (!entry || typeof entry !== 'object' || entry.enabled !== true) continue;
    if (entry.source === 'builtin') continue;
    const ownEnv = stringRecord(entry.env);
    const expand = expander(ownEnv);
    let transport: GatewayTransport;
    if (typeof entry.command === 'string' && entry.command) {
      transport = {
        type: 'stdio',
        command: expand(entry.command),
        args: Array.isArray(entry.args) ? entry.args.filter((arg): arg is string => typeof arg === 'string').map(expand) : [],
        env: Object.fromEntries(Object.entries(ownEnv).map(([key, value]) => [key, expand(value)])),
        ...(typeof entry.cwd === 'string' && entry.cwd ? { cwd: expand(entry.cwd) } : {}),
      };
    } else if (typeof entry.url === 'string' && entry.url) {
      const headers = stringRecord(entry.headers);
      if (!Object.keys(headers).length) continue;
      transport = { type: 'http', url: expand(entry.url), headers: Object.fromEntries(Object.entries(headers).map(([key, value]) => [key, expand(value)])) };
    } else {
      continue;
    }
    // A variable nobody set would start the server without its login; leave such a server to the CLI.
    const values = transport.type === 'stdio'
      ? [transport.command, ...transport.args, ...Object.values(transport.env ?? {}), transport.cwd ?? '']
      : [transport.url, ...Object.values(transport.headers ?? {})];
    if (values.some(hasPlaceholder)) continue;
    out.push({ name, origin: 'cli', transport, allow: allowList(entry.tools), overridden: entry.disabled === true });
  }
  return out;
}

/**
 * Whether a server is loaded on demand: the user's choice when there is one, else on demand when its tool list is
 * known and longer than the threshold. An unknown list stays direct until it has been read once.
 */
export function chooseExposure(name: string, toolCount: number | null, choices: Record<string, Exposure>): Exposure {
  const chosen = choices[name];
  if (chosen === 'direct' || chosen === 'deferred') return chosen;
  return toolCount !== null && toolCount > LAZY_TOOL_THRESHOLD ? 'deferred' : 'direct';
}

/** What the tool list of a server depends on: a changed command or address reads it again. */
export function serverKey(server: GatewayServer): string {
  const t = server.transport;
  const basis = t.type === 'stdio' ? { c: t.command, a: t.args, d: t.cwd ?? '' } : { u: t.url };
  return crypto.createHash('sha256').update(JSON.stringify(basis)).digest('hex').slice(0, 16);
}

// ---------- search ----------

const terms = (text: string) => text.toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 1);

/** The tools that best match a query: every term in the name counts three times, in the description once. */
export function searchTools<T extends { server: string; tool: GatewayTool }>(entries: T[], query: string, limit: number): T[] {
  const wanted = terms(query);
  if (!wanted.length) return entries.slice(0, limit);
  const scored = entries.map((entry) => {
    const name = `${entry.server} ${entry.tool.name}`.toLowerCase();
    const description = entry.tool.description.toLowerCase();
    let score = 0;
    let matched = 0;
    for (const term of wanted) {
      const inName = name.includes(term);
      const inDescription = description.includes(term);
      if (inName || inDescription) matched += 1;
      score += (inName ? 3 : 0) + (inDescription ? 1 : 0);
    }
    // A tool matching more of the terms wins over one matching a single term many ways.
    return { entry, score: matched * 10 + score };
  }).filter((item) => item.score > 0);
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map((item) => item.entry);
}

// ---------- the MCP client ----------

interface Pending {
  resolve: (value: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

const PROTOCOL_VERSION = '2025-03-26';

/** Where a bare command name is on PATH (npx → npx.cmd on Windows), or the name itself. */
function locate(command: string, env: NodeJS.ProcessEnv): string {
  if (path.isAbsolute(command) || /[\\/]/.test(command)) return resolveExecutable(command) ?? command;
  const dirs = (env.PATH ?? env.Path ?? '').split(path.delimiter).filter(Boolean);
  for (const dir of dirs) {
    const found = resolveExecutable(path.join(dir, command));
    if (found) return found;
  }
  return command;
}

/** One connection to one MCP server: stdio (newline-delimited JSON-RPC) or HTTP (JSON or an event stream). */
export class McpConnection {
  #server: GatewayServer;
  #child: ChildProcess | null = null;
  #pending = new Map<number, Pending>();
  #nextId = 1;
  #buffer = '';
  #stderr = '';
  #sessionHeader: string | null = null;
  #closed = false;
  #ready: Promise<void> | null = null;

  constructor(server: GatewayServer) {
    this.#server = server;
  }

  get closed(): boolean {
    return this.#closed;
  }

  start(): Promise<void> {
    this.#ready ??= this.#start();
    return this.#ready;
  }

  async #start(): Promise<void> {
    const t = this.#server.transport;
    if (t.type === 'stdio') {
      const env = { ...process.env, ...t.env };
      const built = buildCommand(locate(t.command, env), t.args);
      const child = spawn(built.command, built.args, {
        cwd: t.cwd && fs.existsSync(t.cwd) ? t.cwd : undefined,
        env,
        stdio: ['pipe', 'pipe', 'pipe'],
        windowsHide: true,
        windowsVerbatimArguments: built.verbatim,
      });
      this.#child = child;
      child.stdout?.setEncoding('utf8');
      child.stdout?.on('data', (chunk: string) => this.#onData(chunk));
      child.stderr?.setEncoding('utf8');
      child.stderr?.on('data', (chunk: string) => {
        this.#stderr = (this.#stderr + chunk).slice(-2000);
      });
      child.on('error', (error) => this.#fail(error));
      child.on('exit', (code) => this.#fail(new Error(`the ${this.#server.name} MCP server exited (code ${code ?? 'none'})${this.#stderr.trim() ? `: ${this.#stderr.trim().slice(-400)}` : ''}`)));
    }
    await this.request('initialize', {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'howlness', version: '0.1.0' },
    }, START_TIMEOUT_MS);
    await this.#notify('notifications/initialized', {});
  }

  async listTools(): Promise<GatewayTool[]> {
    await this.start();
    const tools: GatewayTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 50; page += 1) {
      const result = await this.request('tools/list', cursor ? { cursor } : {}, LIST_TIMEOUT_MS);
      for (const tool of Array.isArray(result.tools) ? result.tools as Array<Record<string, unknown>> : []) {
        if (typeof tool.name !== 'string') continue;
        tools.push({
          name: tool.name,
          description: typeof tool.description === 'string' ? tool.description : '',
          inputSchema: tool.inputSchema && typeof tool.inputSchema === 'object' ? tool.inputSchema as Record<string, unknown> : { type: 'object' },
        });
      }
      cursor = typeof result.nextCursor === 'string' && result.nextCursor ? result.nextCursor : undefined;
      if (!cursor) break;
    }
    return tools;
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, unknown>> {
    await this.start();
    return this.request('tools/call', { name, arguments: args }, CALL_TIMEOUT_MS, signal);
  }

  request(method: string, params: Record<string, unknown>, timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
    if (this.#closed) return Promise.reject(new Error(`the ${this.#server.name} MCP server is not running`));
    const id = this.#nextId++;
    const message = { jsonrpc: '2.0', id, method, params };
    if (this.#server.transport.type === 'http') return this.#post(message, id, timeoutMs, signal);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        reject(new Error(`the ${this.#server.name} MCP server did not answer ${method} in ${Math.round(timeoutMs / 1000)} s`));
      }, timeoutMs);
      this.#pending.set(id, { resolve, reject, timer });
      signal?.addEventListener('abort', () => {
        const pending = this.#pending.get(id);
        if (!pending) return;
        clearTimeout(pending.timer);
        this.#pending.delete(id);
        void this.#notify('notifications/cancelled', { requestId: id, reason: 'stopped' }).catch(() => undefined);
        reject(new Error('stopped'));
      }, { once: true });
      this.#write(message);
    });
  }

  async #notify(method: string, params: Record<string, unknown>): Promise<void> {
    const message = { jsonrpc: '2.0', method, params };
    if (this.#server.transport.type === 'http') {
      await this.#post(message, null, 30_000).catch(() => undefined);
      return;
    }
    this.#write(message);
  }

  #write(message: unknown): void {
    this.#child?.stdin?.write(`${JSON.stringify(message)}\n`);
  }

  #onData(chunk: string): void {
    this.#buffer += chunk;
    let newline = this.#buffer.indexOf('\n');
    while (newline >= 0) {
      const line = this.#buffer.slice(0, newline).trim();
      this.#buffer = this.#buffer.slice(newline + 1);
      if (line) this.#onMessage(line);
      newline = this.#buffer.indexOf('\n');
    }
  }

  #onMessage(line: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(line) as Record<string, unknown>;
    } catch {
      return; // a server's stray log line on stdout
    }
    if (typeof message.method === 'string') {
      // A request from the server (ping, roots/list): answer so it does not wait.
      if (message.id === undefined) return;
      this.#write(message.method === 'ping'
        ? { jsonrpc: '2.0', id: message.id, result: {} }
        : { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: 'not supported' } });
      return;
    }
    const pending = typeof message.id === 'number' ? this.#pending.get(message.id) : undefined;
    if (!pending) return;
    this.#pending.delete(message.id as number);
    clearTimeout(pending.timer);
    this.#settle(message, pending.resolve, pending.reject);
  }

  #settle(message: Record<string, unknown>, resolve: (value: Record<string, unknown>) => void, reject: (error: Error) => void): void {
    const error = message.error as { message?: string } | undefined;
    if (error) reject(new Error(error.message ?? 'the MCP server reported an error'));
    else resolve((message.result ?? {}) as Record<string, unknown>);
  }

  async #post(message: Record<string, unknown>, id: number | null, timeoutMs: number, signal?: AbortSignal): Promise<Record<string, unknown>> {
    const t = this.#server.transport as Extract<GatewayTransport, { type: 'http' }>;
    const timeout = AbortSignal.timeout(timeoutMs);
    const response = await fetch(t.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json, text/event-stream',
        'mcp-protocol-version': PROTOCOL_VERSION,
        ...t.headers,
        ...(this.#sessionHeader ? { 'mcp-session-id': this.#sessionHeader } : {}),
      },
      body: JSON.stringify(message),
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    const session = response.headers.get('mcp-session-id');
    if (session) this.#sessionHeader = session;
    if (id === null) return {};
    if (!response.ok) throw new Error(`the ${this.#server.name} MCP server answered HTTP ${response.status}`);
    const text = await response.text();
    const candidates = /text\/event-stream/i.test(response.headers.get('content-type') ?? '')
      ? text.split(/\r?\n/).filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim())
      : [text];
    for (const candidate of candidates) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(candidate);
      } catch {
        continue;
      }
      for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
        const reply = item as Record<string, unknown>;
        if (reply && reply.id === id) {
          return new Promise((resolve, reject) => this.#settle(reply, resolve, reject));
        }
      }
    }
    throw new Error(`the ${this.#server.name} MCP server sent no answer`);
  }

  #fail(error: Error): void {
    if (this.#closed) return;
    this.#closed = true;
    for (const pending of this.#pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(error);
    }
    this.#pending.clear();
  }

  close(): void {
    this.#fail(new Error(`the ${this.#server.name} MCP server was closed`));
    const child = this.#child;
    this.#child = null;
    if (!child || child.exitCode !== null) return;
    child.stdin?.end();
    if (process.platform === 'win32' && child.pid) {
      // cmd.exe shims (npx, uvx) leave the real server behind unless the whole tree goes.
      spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true, stdio: 'ignore' }).on('error', () => undefined);
    } else {
      child.kill();
    }
  }
}

// ---------- the gateway ----------

interface CacheFile {
  version: 1;
  servers: Record<string, { key: string; tools: GatewayTool[]; at: string }>;
}

export interface GatewayCallResult {
  text: string;
  images: ToolImageBlock[];
  isError: boolean;
}

export interface McpGatewayOptions {
  /** Where tool lists are kept between runs. */
  cacheFile: string;
  /** Where the user's per-server choice lives (`{ "<server>": "direct" | "deferred" }`). */
  choicesFile: string;
  connect?: (server: GatewayServer) => McpConnection;
}

/** The CLI's servers loaded on demand, their cached tool lists, and the connections opened to call them. */
export class McpGateway {
  #options: McpGatewayOptions;
  #cache: CacheFile;
  #cli: CliServer[] = [];
  /** What the running CLI process was started without: fixed until it restarts. */
  #launched: CliServer[] = [];
  #connections = new Map<string, { connection: McpConnection; key: string; idle: NodeJS.Timeout | null }>();
  #discovering: Promise<boolean> | null = null;

  constructor(options: McpGatewayOptions) {
    this.#options = options;
    this.#cache = this.#readCache();
  }

  /** The user's choice per server; a missing or broken file is no choice. */
  choices(): Record<string, Exposure> {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.#options.choicesFile, 'utf8')) as Record<string, unknown>;
      return Object.fromEntries(Object.entries(parsed).filter((entry): entry is [string, Exposure] => entry[1] === 'direct' || entry[1] === 'deferred'));
    } catch {
      return {};
    }
  }

  /** Read the CLI's list again; returns the CLI servers to load on demand. */
  planCli(listText: string): CliServer[] {
    this.#cli = proxyableCliServers(listText);
    return this.deferredCli();
  }

  /** Mark the plan the CLI process was started with: these servers are reached through the gateway. */
  launched(servers: CliServer[]): void {
    this.#launched = servers;
  }

  /** The CLI servers the running CLI process does not load, so sessions reach them here. */
  launchedCli(): CliServer[] {
    return this.#launched;
  }

  deferredCli(): CliServer[] {
    const choices = this.choices();
    return this.#cli.filter((server) => {
      const cached = this.cachedTools(server);
      return chooseExposure(server.name, cached ? visibleTools(server, cached).length : null, choices) === 'deferred';
    });
  }

  /** The tool list read before, when the server's command or address has not changed since. */
  cachedTools(server: GatewayServer): GatewayTool[] | null {
    const hit = this.#cache.servers[`${server.origin}:${server.name}`];
    return hit && hit.key === serverKey(server) ? hit.tools : null;
  }

  /**
   * Read the tool lists of the CLI servers not read yet (each started once, then stopped). True when that changed
   * which servers are loaded on demand, so the CLI has to be restarted without them.
   */
  discoverCli(): Promise<boolean> {
    this.#discovering ??= (async () => {
      const before = this.deferredCli().map((server) => server.name).join('\n');
      const choices = this.choices();
      // A server the user pinned to direct is never started by the engine.
      const missing = this.#cli.filter((server) => choices[server.name] !== 'direct' && !this.cachedTools(server));
      for (const server of missing) {
        const connection = this.#connect(server);
        try {
          this.#remember(server, await connection.listTools());
        } catch {
          // unreachable now: it stays with the CLI, and is tried again next start
        } finally {
          connection.close();
        }
      }
      return this.deferredCli().map((server) => server.name).join('\n') !== before;
    })().finally(() => {
      this.#discovering = null;
    });
    return this.#discovering;
  }

  /** The server's tools: from the cache, else read from the running server (and kept). */
  async tools(server: GatewayServer): Promise<GatewayTool[]> {
    const cached = this.cachedTools(server);
    if (cached) return visibleTools(server, cached);
    const tools = await this.#use(server, (connection) => connection.listTools());
    this.#remember(server, tools);
    return visibleTools(server, tools);
  }

  async call(server: GatewayServer, tool: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<GatewayCallResult> {
    const result = await this.#use(server, (connection) => connection.callTool(tool, args, signal));
    const content = Array.isArray(result.content) ? result.content as Array<Record<string, unknown>> : [];
    const text = content.map((block) => {
      if (block.type === 'text' && typeof block.text === 'string') return block.text;
      if (block.type === 'resource' && block.resource && typeof (block.resource as { text?: unknown }).text === 'string') return (block.resource as { text: string }).text;
      return '';
    }).filter(Boolean).join('\n');
    const images = content
      .filter((block) => block.type === 'image' && typeof block.data === 'string' && typeof block.mimeType === 'string')
      .map((block) => ({ data: block.data as string, mimeType: block.mimeType as string }));
    const structured = !text && result.structuredContent !== undefined ? JSON.stringify(result.structuredContent) : '';
    return { text: text || structured || '(no output)', images, isError: result.isError === true };
  }

  dispose(): void {
    for (const entry of this.#connections.values()) {
      if (entry.idle) clearTimeout(entry.idle);
      entry.connection.close();
    }
    this.#connections.clear();
  }

  async #use<T>(server: GatewayServer, work: (connection: McpConnection) => Promise<T>): Promise<T> {
    const id = `${server.origin}:${server.name}`;
    const key = serverKey(server) + JSON.stringify(server.transport.type === 'stdio' ? server.transport.env : server.transport.headers);
    let entry = this.#connections.get(id);
    if (entry && (entry.connection.closed || entry.key !== key)) {
      if (entry.idle) clearTimeout(entry.idle);
      entry.connection.close();
      this.#connections.delete(id);
      entry = undefined;
    }
    if (!entry) {
      entry = { connection: this.#connect(server), key, idle: null };
      this.#connections.set(id, entry);
    }
    if (entry.idle) clearTimeout(entry.idle);
    entry.idle = null;
    try {
      return await work(entry.connection);
    } finally {
      const current = this.#connections.get(id);
      if (current === entry) {
        entry.idle = setTimeout(() => {
          if (this.#connections.get(id) !== entry) return;
          this.#connections.delete(id);
          entry!.connection.close();
        }, IDLE_MS);
        entry.idle.unref?.();
      }
    }
  }

  #connect(server: GatewayServer): McpConnection {
    return this.#options.connect?.(server) ?? new McpConnection(server);
  }

  #remember(server: GatewayServer, tools: GatewayTool[]): void {
    this.#cache.servers[`${server.origin}:${server.name}`] = { key: serverKey(server), tools, at: new Date().toISOString() };
    try {
      ensureDir(path.dirname(this.#options.cacheFile));
      fs.writeFileSync(this.#options.cacheFile, `${JSON.stringify(this.#cache)}\n`);
    } catch {
      // the cache only saves a start next time
    }
  }

  #readCache(): CacheFile {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.#options.cacheFile, 'utf8')) as CacheFile;
      if (parsed && parsed.version === 1 && parsed.servers && typeof parsed.servers === 'object') return parsed;
    } catch {
      // first run, or a broken file: read the lists again
    }
    return { version: 1, servers: {} };
  }
}
