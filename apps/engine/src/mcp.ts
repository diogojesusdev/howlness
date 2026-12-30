import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BulkOutcome,
  McpExposure,
  McpOrigin,
  McpServerConfig,
  McpServerInfo,
  McpServerInput,
  McpTransport,
} from '@howlness/protocol';
import { AssetError } from './assets.js';
import { scopeOverrideValue } from './capability-scope.js';
import { copilotMcpFile, copilotPluginRoots } from './copilot/resources.js';
import { userResourcePath } from './home.js';
import { paths } from './paths.js';
import { forget, isDisabled, isPluginMcpOn, setDisabled } from './resource-state.js';
import { readJson, writeJson } from './store.js';
import { discardedOf, forgetEdits, originalOf, overrideReverted, overrideSaved, rememberOriginal, takeDiscarded } from './resource-edits.js';

const SERVER_NAME = /^[A-Za-z0-9_-]+$/;
const EXPOSURES: McpExposure[] = ['direct', 'deferred', 'codemode', 'hidden'];

interface RawEntry {
  name: string;
  origin: McpOrigin;
  source: string;
  config: McpServerConfig;
  /** The installed Copilot plugin that declares it, when origin is `plugin`. */
  plugin?: string;
  /** That plugin's folder, for `${COPILOT_PLUGIN_ROOT}` and its aliases. */
  pluginRoot?: string;
}

interface Loaded {
  entries: RawEntry[];
  errors: string[];
}

export function userMcpFile(): string {
  return userResourcePath('mcp.json');
}

function trustFile(): string {
  return path.join(paths.root(), 'mcp-trust.json');
}

/** Project files GitHub Copilot CLI reads, plus PI's own file; closer entries win. */
export function projectMcpFiles(cwd: string): string[] {
  if (!cwd) return [];
  return [
    path.join(cwd, '.pi', 'mcp.json'),
    path.join(cwd, '.github', 'mcp.json'),
    path.join(cwd, '.mcp.json'),
  ];
}

function stringMap(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (entry === undefined || entry === null) continue;
    out[key] = String(entry);
  }
  return Object.keys(out).length ? out : undefined;
}

function stringList(value: unknown): string[] | undefined {
  if (Array.isArray(value)) return value.map((entry) => String(entry).trim()).filter(Boolean);
  if (typeof value === 'string') return value.split(',').map((entry) => entry.trim()).filter(Boolean);
  return undefined;
}

function normalizeTimeout(value: unknown): number | undefined {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || number <= 0) return undefined;
  // GitHub CLI documents milliseconds; PI uses seconds. Values above 1000 are ms.
  const seconds = number > 1000 ? Math.round(number / 1000) : Math.round(number);
  return Math.max(1, Math.min(600, seconds));
}

function validExposure(value: unknown): McpExposure | undefined {
  return typeof value === 'string' && EXPOSURES.includes(value as McpExposure) ? value as McpExposure : undefined;
}

function exposureFor(
  tools: string[],
  explicit?: McpExposure,
  toolExposure?: Record<string, McpExposure>,
): { exposure: McpExposure; toolExposure?: Record<string, McpExposure> } {
  if (tools.length === 0) return { exposure: 'hidden' };
  if (toolExposure) return { exposure: explicit ?? 'hidden', toolExposure };
  if (tools.includes('*')) return { exposure: explicit ?? 'direct' };
  const selected: Record<string, McpExposure> = {};
  const perTool = explicit && explicit !== 'hidden' ? explicit : 'direct';
  for (const tool of tools) selected[tool] = perTool;
  return { exposure: 'hidden', toolExposure: selected };
}

/** Accept GitHub's `mcpServers` shape (including `type: "local"`) and PI's variants. */
export function normalizeMcpServer(name: string, raw: unknown): McpServerConfig {
  if (!SERVER_NAME.test(name)) {
    throw new AssetError(`MCP server name "${name}" must use letters, digits, _ or -.`);
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AssetError(`MCP server "${name}" must be a JSON object.`);
  }
  const value = raw as Record<string, unknown>;
  const declaredType = typeof value.type === 'string' ? value.type.toLowerCase() : '';
  if (declaredType === 'sse') {
    throw new AssetError('SSE is not supported. Point the server at its Streamable HTTP endpoint instead.');
  }
  const command = typeof value.command === 'string' ? value.command.trim() : '';
  const url = typeof value.url === 'string' ? value.url.trim() : '';
  const wantsStdio = declaredType === 'stdio' || declaredType === 'local';
  const wantsHttp = declaredType === 'http' || declaredType === 'streamable-http';
  if (wantsStdio && !command) throw new AssetError(`MCP server "${name}" is stdio but has no command.`);
  if (wantsHttp && !url) throw new AssetError(`MCP server "${name}" is http but has no url.`);
  const transport: McpTransport = wantsStdio
    ? 'stdio'
    : wantsHttp
      ? 'http'
      : command
        ? 'stdio'
        : url
          ? 'http'
          : (() => {
            throw new AssetError(`MCP server "${name}" needs a command or a url.`);
          })();
  if (transport === 'stdio' && !command) throw new AssetError(`MCP server "${name}" needs a command.`);
  if (transport === 'http' && !/^https?:\/\//i.test(url)) throw new AssetError(`MCP server "${name}" needs an http(s) url.`);

  const tools = stringList(value.tools) ?? ['*'];
  const explicitExposure = validExposure(value.exposure);
  const toolExposure = value.toolExposure && typeof value.toolExposure === 'object' && !Array.isArray(value.toolExposure)
    ? Object.fromEntries(
      Object.entries(value.toolExposure as Record<string, unknown>)
        .map(([key, entry]) => [key, validExposure(entry)] as const)
        .filter((entry): entry is readonly [string, McpExposure] => Boolean(entry[1])),
    )
    : undefined;
  const exposure = exposureFor(tools, explicitExposure, toolExposure);
  const config: McpServerConfig = {
    ...value,
    type: transport === 'stdio' ? 'local' : 'http',
    enabled: value.enabled === false || value.disabled === true ? false : true,
  };
  delete config.disabled;
  if (transport === 'stdio') {
    config.command = command;
    config.args = stringList(value.args) ?? [];
    config.env = stringMap(value.env);
    if (typeof value.cwd === 'string' && value.cwd.trim()) config.cwd = value.cwd.trim();
    delete config.url;
    delete config.headers;
  } else {
    config.url = url;
    config.headers = stringMap(value.headers);
    delete config.command;
    delete config.args;
    delete config.env;
    delete config.cwd;
  }
  config.tools = tools;
  const timeout = normalizeTimeout(value.timeout);
  if (timeout) config.timeout = timeout;
  else delete config.timeout;
  if (typeof value.description === 'string' && value.description.trim()) config.description = value.description.trim();
  if (value.onRequest === true || value.onRequest === 'true') config.onRequest = true;
  else delete config.onRequest;
  const disabledTools = [...new Set(stringList(value.disabledTools) ?? [])];
  if (disabledTools.length) config.disabledTools = disabledTools;
  else delete config.disabledTools;
  if (exposure.toolExposure) config.toolExposure = exposure.toolExposure;
  config.exposure = exposure.exposure;
  config.enabled = config.enabled !== false;
  return config;
}

function readConfigFile(file: string): { servers: Map<string, McpServerConfig>; errors: string[] } {
  const errors: string[] = [];
  const servers = new Map<string, McpServerConfig>();
  if (!fs.existsSync(file)) return { servers, errors };
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    errors.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    return { servers, errors };
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    errors.push(`${file}: expected a JSON object`);
    return { servers, errors };
  }
  const root = parsed as Record<string, unknown>;
  let rawServers: Record<string, unknown> | null = null;
  if (root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)) {
    rawServers = root.mcpServers as Record<string, unknown>;
  } else {
    // GitHub also accepts a bare top-level object of server names in project files.
    rawServers = {};
    for (const [key, value] of Object.entries(root)) {
      if (key.startsWith('$') || key === 'autoEnableCodemode') continue;
      if (value && typeof value === 'object' && !Array.isArray(value)
        && ('command' in value || 'url' in value || 'type' in value)) {
        rawServers[key] = value;
      }
    }
  }
  for (const [name, value] of Object.entries(rawServers)) {
    try {
      servers.set(name, normalizeMcpServer(name, value));
    } catch (error) {
      errors.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
  return { servers, errors };
}

/** The MCP file an installed plugin declares in its plugin.json, or its `.mcp.json` fallback. */
function pluginMcpFile(root: string, errors: string[]): string | null {
  const manifest = path.join(root, 'plugin.json');
  let pointer: unknown;
  if (fs.existsSync(manifest)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(manifest, 'utf8')) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        errors.push(`${manifest}: expected a JSON object`);
        return null;
      }
      pointer = (parsed as Record<string, unknown>).mcpServers;
    } catch (error) {
      errors.push(`${manifest}: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }
  if (typeof pointer === 'string' && pointer.trim()) {
    const file = path.resolve(root, pointer.trim());
    if (!fs.existsSync(file)) {
      errors.push(`${manifest}: mcpServers points to ${pointer.trim()}, which does not exist`);
      return null;
    }
    return file;
  }
  const fallback = path.join(root, '.mcp.json');
  return pointer === undefined && fs.existsSync(fallback) ? fallback : null;
}

function loadEntries(cwd: string): Loaded {
  const entries: RawEntry[] = [];
  const errors: string[] = [];
  const byName = new Map<string, RawEntry>();
  const addFile = (file: string, origin: McpOrigin): void => {
    const loaded = readConfigFile(file);
    errors.push(...loaded.errors);
    for (const [name, config] of loaded.servers) {
      byName.set(name, { name, origin, source: file, config });
    }
  };
  // Later sources win by name: Copilot's own file is the weakest, then installed plugins, then the user's file and the
  // project's files. Within plugins the CLI's first declaration wins, so the sorted scan picks the same one.
  addFile(copilotMcpFile(), 'copilot');
  const pluginNames = new Set<string>();
  for (const { plugin, dir } of copilotPluginRoots()) {
    const file = pluginMcpFile(dir, errors);
    if (!file) continue;
    const loaded = readConfigFile(file);
    errors.push(...loaded.errors);
    for (const [name, config] of loaded.servers) {
      if (pluginNames.has(name)) continue;
      pluginNames.add(name);
      byName.set(name, { name, origin: 'plugin', source: file, config, plugin, pluginRoot: dir });
    }
  }
  addFile(userMcpFile(), 'user');
  for (const file of projectMcpFiles(cwd)) addFile(file, 'project');
  for (const entry of byName.values()) entries.push(entry);
  return { entries, errors };
}

function stable(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stable).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort()
      .map((key) => `${JSON.stringify(key)}:${stable((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function configHash(config: McpServerConfig): string {
  return crypto.createHash('sha256').update(stable(config)).digest('hex');
}

function trustKey(source: string, name: string): string {
  return `${source}#${name}`;
}

function readTrust(): Record<string, string> {
  return readJson<Record<string, string>>(trustFile(), {});
}

function writeTrust(trust: Record<string, string>): void {
  if (!Object.keys(trust).length) {
    fs.rmSync(trustFile(), { force: true });
    return;
  }
  writeJson(trustFile(), trust);
}

function isTrusted(entry: RawEntry): boolean {
  if (entry.origin === 'user') return true;
  return readTrust()[trustKey(entry.source, entry.name)] === configHash(entry.config);
}

function infoFor(entry: RawEntry, scopeId?: string | null): McpServerInfo {
  const trusted = isTrusted(entry);
  const config = entry.config;
  const explicitPluginOn = entry.origin === 'plugin' && isPluginMcpOn('plugin', entry.name);
  const definedOff = entry.origin === 'plugin' && config.enabled === false;
  // Configure's answer is the server's own file plus the app-wide switch; this workspace may override either way.
  const inheritedOn = (config.enabled !== false || explicitPluginOn) && !isDisabled('mcp', entry.origin, entry.name);
  const override = scopeOverrideValue('mcp', entry.origin, entry.name, scopeId);
  const on = override ? override === 'on' : inheritedOn;
  const switchedOff = !on;
  const transport: McpTransport = config.command ? 'stdio' : 'http';
  const tools = config.tools ?? ['*'];
  const exposure = exposureFor(tools, validExposure(config.exposure), config.toolExposure).exposure;
  return {
    name: entry.name,
    origin: entry.origin,
    source: entry.source,
    enabled: on && (entry.origin === 'user' || trusted),
    trusted,
    transport,
    summary: transport === 'stdio'
      ? [config.command, ...(config.args ?? [])].filter(Boolean).join(' ')
      : config.url ?? '',
    tools,
    exposure,
    config,
    ...(switchedOff ? { disabled: true } : {}),
    ...(config.onRequest ? { onRequest: true } : {}),
    ...(config.disabledTools?.length ? { disabledTools: config.disabledTools } : {}),
    ...(entry.origin === 'user' && PRESET_SERVERS[entry.name] ? { preset: PRESET_SERVERS[entry.name] } : {}),
    ...(entry.origin === 'plugin' ? {
      ...(entry.plugin ? { plugin: entry.plugin } : {}),
      ...(definedOff ? { definedOff: true } : {}),
    } : {}),
    ...editOf(entry),
  };
}

const MODELLED_FIELDS = new Set(['type', 'command', 'args', 'env', 'cwd', 'url', 'headers', 'tools', 'enabled', 'description', 'timeout',
  'exposure', 'toolExposure', 'oauth', 'auth', 'onRequest', 'disabledTools']);

/** The servers howlness presets install into the user's mcp.json, by server name: listed under Howlness. */
const PRESET_SERVERS: Record<string, string> = { kubernetes: 'kubernetes', jira: 'jira' };

/** Edits are tracked for Copilot's own entries (changed in place) and for preset installs (changed after install). */
function editKey(origin: McpOrigin, name: string): string | null {
  if (origin === 'copilot') return `copilot-mcp:${name}`;
  if (origin === 'user' && PRESET_SERVERS[name]) return `preset-mcp:${name}`;
  return null;
}

function rawEntry(file: string, name: string): unknown {
  return serversOf(readRoot(file))[name];
}

/** The on/off switch is not an edit. */
function withoutSwitch(value: unknown): unknown {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
  const { enabled: _enabled, ...rest } = value as Record<string, unknown>;
  return rest;
}

/** `value` with the switch of `current`, so reverting or restoring does not turn a server on or off. */
function keepSwitch(value: unknown, current: unknown): unknown {
  const rest = withoutSwitch(value);
  const enabled = current && typeof current === 'object' ? (current as Record<string, unknown>).enabled : undefined;
  return rest && typeof rest === 'object' && enabled !== undefined ? { ...rest, enabled } : rest;
}

function editOf(entry: RawEntry): { edit?: McpServerInfo['edit'] } {
  const key = editKey(entry.origin, entry.name);
  if (!key) return {};
  const original = originalOf(key);
  const edited = original !== undefined && original !== null && stable(withoutSwitch(JSON.parse(original))) !== stable(withoutSwitch(rawEntry(entry.source, entry.name)));
  const canRestore = discardedOf(key) !== undefined;
  return edited || canRestore ? { edit: { edited, canRestore } } : {};
}

/**
 * Back to the original entry: Copilot's before howlness changed it, or the one the preset installed. The user's entry is
 * kept for `restoreMcpServer` until they save again.
 */
export function revertMcpServer(cwd: string, name: string): McpServerInfo {
  const server = getMcpServer(cwd, name);
  const key = editKey(server.origin, name);
  const original = key ? originalOf(key) : undefined;
  if (!key || original === undefined || original === null) throw new AssetError('That MCP server has no edit to revert.', 404);
  const current = rawEntry(server.source, name);
  overrideReverted(key, JSON.stringify(current));
  writeRawServer(server.source, name, keepSwitch(JSON.parse(original), current));
  return getMcpServer(cwd, name);
}

/** Write back the entry `revertMcpServer` kept. */
export function restoreMcpServer(cwd: string, name: string): McpServerInfo {
  const server = getMcpServer(cwd, name);
  const key = editKey(server.origin, name);
  const text = key ? takeDiscarded(key) : undefined;
  if (text === undefined) throw new AssetError('That MCP server has no edit to restore.', 404);
  writeRawServer(server.source, name, keepSwitch(JSON.parse(text), rawEntry(server.source, name)));
  return getMcpServer(cwd, name);
}

const ORIGIN_ORDER: Record<McpOrigin, number> = { project: 0, user: 1, plugin: 2, copilot: 3 };

export function listMcpServers(cwd: string, scopeId?: string | null): McpServerInfo[] {
  const loaded = loadEntries(cwd);
  return loaded.entries.map((entry) => infoFor(entry, scopeId)).sort((a, b) => {
    if (a.origin !== b.origin) return ORIGIN_ORDER[a.origin] - ORIGIN_ORDER[b.origin];
    return a.name.localeCompare(b.name);
  });
}

export function mcpConfigErrors(cwd: string): string[] {
  return loadEntries(cwd).errors;
}

export function getMcpServer(cwd: string, name: string, scopeId?: string | null): McpServerInfo {
  const server = listMcpServers(cwd, scopeId).find((entry) => entry.name === name);
  if (!server) throw new AssetError(`No MCP server named "${name}" is configured here.`, 404);
  return server;
}

/** The most on-request servers one session may ask for. */
const MAX_REQUESTED = 10;

/** A session's `mcp` request, cleaned: valid server names, no duplicates, at most ten. */
export function cleanMcpRequest(value: unknown): string[] {
  const list = stringList(value) ?? [];
  return [...new Set(list.filter((name) => SERVER_NAME.test(name)))].slice(0, MAX_REQUESTED);
}

/**
 * The entries a session should connect (PI's MCP extension, and the Copilot
 * CLI's `session/new` list).
 *
 * Per-session hook: an entry with `onRequest: true` is included only when its
 * name is in `requested` (the session's `mcp` list, from its preset or its
 * OpenSpec stage); every other entry is included as before. An entry's
 * `disabledTools` become `toolExposure: { <tool>: 'hidden' }`, so PI never
 * registers them, and are returned as `disabledTools` for the tool gate.
 */
export function sessionMcpConfig(cwd: string, requested: string[] = [], scopeId?: string | null): {
  servers: Array<{
    name: string;
    source: string;
    scope: McpOrigin;
    enabled: boolean;
    config: Record<string, unknown>;
    disabledTools: string[];
  }>;
  errors: string[];
} {
  const loaded = loadEntries(cwd);
  const wanted = new Set(requested);
  const servers = loaded.entries.filter((entry) => !entry.config.onRequest || wanted.has(entry.name)).map((entry) => {
    const info = infoFor(entry, scopeId);
    const config = entry.origin === 'plugin' ? expandPluginConfig(entry, info.config) : info.config;
    const tools = config.tools ?? ['*'];
    const exposure = exposureFor(tools, validExposure(config.exposure), config.toolExposure);
    const disabledTools = config.disabledTools ?? [];
    const toolExposure: Record<string, McpExposure> | undefined = disabledTools.length
      ? { ...(exposure.toolExposure ?? {}), ...Object.fromEntries(disabledTools.map((tool) => [tool, 'hidden' as const])) }
      : exposure.toolExposure;
    const result: Record<string, unknown> = {
      type: info.transport === 'stdio' ? 'stdio' : 'http',
      enabled: info.enabled,
      exposure: exposure.exposure,
    };
    if (info.transport === 'stdio') {
      result.command = config.command;
      result.args = config.args ?? [];
      result.env = config.env;
      result.cwd = config.cwd;
    } else {
      result.url = config.url;
      result.headers = config.headers;
      if (entry.origin === 'user') result.auth = config.auth;
    }
    if (toolExposure) result.toolExposure = toolExposure;
    if (config.timeout) result.timeout = config.timeout;
    if (config.description) result.description = config.description;
    if (config.oauth) result.oauth = config.oauth;
    if (config.protocol) result.protocol = config.protocol;
    return {
      name: entry.name,
      source: entry.source,
      scope: entry.origin,
      enabled: info.enabled,
      config: Object.fromEntries(Object.entries(result).filter(([, value]) => value !== undefined)),
      disabledTools,
    };
  });
  return { servers, errors: loaded.errors };
}

/** The disabled tools of the enabled servers a session connects (see `sessionMcpConfig`). */
export function sessionDisabledMcpTools(cwd: string, requested: string[] = [], scopeId?: string | null): Array<{ name: string; disabledTools: string[] }> {
  try {
    return sessionMcpConfig(cwd, requested, scopeId).servers
      .filter((server) => server.enabled && server.disabledTools.length)
      .map((server) => ({ name: server.name, disabledTools: server.disabledTools }));
  } catch {
    return [];
  }
}

const escapeRegExp = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The `mcp__<server>__<tool>` name for a Copilot CLI call that targets one of the given servers, or null. The CLI
 * labels MCP calls by a guessed kind (often "read") and names them `<server>-<tool>`, `<server>(<tool>)` or `<server>/<tool>`.
 */
export function canonicalMcpName(name: string, title: string, serverNames: readonly string[]): string | null {
  for (const raw of [name, title]) {
    const text = (raw ?? '').trim();
    if (!text) continue;
    if (/^mcp__.+?__.+/.test(text)) return text;
    for (const server of [...serverNames].sort((a, b) => b.length - a.length)) {
      const match = new RegExp(`^${escapeRegExp(server)}(?:-|/|\\()([A-Za-z0-9_.-]+)\\)?(?:\\s|:|$)`, 'i').exec(text);
      if (match) return `mcp__${server}__${match[1]}`;
    }
  }
  return null;
}

const namespaceOf = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, '_');

/**
 * Why a tool call may not run because it targets a disabled tool of one of the
 * session's servers, or null. It knows the names PI and the Copilot CLI give an
 * MCP tool (`mcp__<server>__<tool>`, `<server>-<tool>`, `<server>(<tool>)`,
 * `<server>/<tool>`) and a call title that names the tool.
 */
/**
 * The MCP server a tool name belongs to, as the Copilot CLI names its tools (`<server>-<tool>`) or PI does
 * (`mcp__<server>__<tool>`). The longest matching server wins, so `github-mcp-server-x` is not taken for a `github` server.
 */
export function mcpServerOfTool(toolName: string, servers: readonly string[]): string | null {
  const name = toolName.trim().toLowerCase();
  let best: string | null = null;
  for (const server of servers) {
    const lower = server.toLowerCase();
    if ((name.startsWith(`${lower}-`) || name.startsWith(`mcp__${lower}__`) || name.startsWith(`mcp__${namespaceOf(server)}__`)) && (!best || server.length > best.length)) best = server;
  }
  return best;
}

export function disabledMcpToolDenial(
  toolName: string,
  title: string,
  servers: Array<{ name: string; disabledTools: string[] }>,
): string | null {
  const name = toolName.trim().toLowerCase();
  for (const server of servers) {
    const prefix = server.name.toLowerCase();
    for (const tool of server.disabledTools) {
      const lower = tool.toLowerCase();
      const forms = [
        `mcp__${prefix}__${lower}`,
        `mcp__${namespaceOf(server.name)}__${namespaceOf(tool)}`,
        `${prefix}-${lower}`,
        `${prefix}(${lower})`,
        `${prefix}/${lower}`,
      ];
      const named = forms.includes(name)
        || (!!title && new RegExp(`(?:^|[^A-Za-z0-9_])${escapeRegExp(tool)}(?:$|[^A-Za-z0-9_])`, 'i').test(title));
      if (named) {
        return `The ${server.name} MCP tool ${tool} is disabled in howlness's MCP settings: no session may call it. `
          + 'Do not retry it; use a read-only tool, or tell the user what you would need.';
      }
    }
  }
  return null;
}

function readRoot(file: string): Record<string, unknown> {
  if (!fs.existsSync(file)) return {};
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
  } catch {
    return {};
  }
}

function serversOf(root: Record<string, unknown>): Record<string, unknown> {
  if (root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)) {
    return root.mcpServers as Record<string, unknown>;
  }
  // GitHub project files also accept a bare top-level map. Migrate it on write.
  const servers: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(root)) {
    if (key.startsWith('$') || key === 'autoEnableCodemode') continue;
    if (value && typeof value === 'object' && !Array.isArray(value)
      && ('command' in value || 'url' in value || 'type' in value)) {
      servers[key] = value;
      delete root[key];
    }
  }
  root.mcpServers = servers;
  return servers;
}

function writeServer(file: string, name: string, config: McpServerConfig): void {
  writeRawServer(file, name, config);
}

function writeRawServer(file: string, name: string, value: unknown): void {
  const root = readRoot(file);
  const servers = serversOf(root);
  servers[name] = value;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(root, null, 2)}\n`, 'utf8');
}

function removeServer(file: string, name: string): boolean {
  const root = readRoot(file);
  const servers = serversOf(root);
  if (!(name in servers)) return false;
  delete servers[name];
  fs.writeFileSync(file, `${JSON.stringify(root, null, 2)}\n`, 'utf8');
  return true;
}

function existingSource(cwd: string, target: 'user' | 'project', name: string, intoLibrary = false): string {
  if (target === 'user') {
    if (intoLibrary) return userMcpFile();
    // A Copilot server is changed in its own file, not shadowed by a copy in howlness's.
    const existing = listMcpServers(cwd).find((entry) => entry.name === name);
    return existing?.origin === 'copilot' ? existing.source : userMcpFile();
  }
  const existing = listMcpServers(cwd).find((entry) => entry.name === name && entry.origin === 'project');
  return existing?.source ?? path.join(cwd, '.mcp.json');
}

/** `intoLibrary` copies the server into howlness's own file even when Copilot defines one of that name (an import). */
export function saveMcpServer(input: McpServerInput, intoLibrary = false): McpServerInfo {
  const name = input.name.trim();
  const config = normalizeMcpServer(name, input.config);
  const target = input.target ?? 'user';
  if (target === 'project' && !input.cwd) throw new AssetError('Choose a folder before saving an MCP server into it.');
  const file = existingSource(input.cwd ?? '', target, name, intoLibrary);
  if (target === 'project' && !file.startsWith(path.resolve(input.cwd ?? ''))) {
    throw new AssetError('That MCP server is outside the active folder.');
  }
  const origin: McpOrigin = target === 'project' ? 'project' : path.resolve(file) === path.resolve(copilotMcpFile()) ? 'copilot' : 'user';
  const key = editKey(origin, name);
  if (key && input.preset) forgetEdits(key);
  else if (key) {
    const before = rawEntry(file, name);
    if (before !== undefined) rememberOriginal(key, JSON.stringify(before));
    overrideSaved(key);
  }
  if (origin === 'copilot') {
    // Keep what Copilot's entry has that howlness does not model; what it models is replaced, so a removed field goes.
    const before = rawEntry(file, name);
    const kept = Object.fromEntries(Object.entries(before && typeof before === 'object' ? before : {})
      .filter(([field]) => !MODELLED_FIELDS.has(field)));
    writeRawServer(file, name, { ...kept, ...config });
  } else {
    writeServer(file, name, config);
  }
  if (key && input.preset) rememberOriginal(key, JSON.stringify(rawEntry(file, name)), true);
  if (target === 'project') {
    const trust = readTrust();
    trust[trustKey(file, name)] = configHash(config);
    writeTrust(trust);
  }
  return getMcpServer(input.cwd ?? '', name);
}

export function toggleMcpServer(cwd: string, name: string, enabled: boolean): McpServerInfo {
  const server = getMcpServer(cwd, name);
  if (server.origin === 'copilot' || server.origin === 'plugin') {
    // Copilot's file and an installed plugin's folder are not howlness's to rewrite: the switch lives in howlness's
    // state, and turning a server on is the user's explicit go-ahead to run it, so trust it too.
    setDisabled('mcp', server.origin, [name], !enabled);
    if (enabled) trustMcpServer(cwd, name);
    return getMcpServer(cwd, name);
  }
  const config: McpServerConfig = { ...server.config, enabled };
  writeServer(server.source, name, config);
  if (server.origin === 'project') {
    const trust = readTrust();
    trust[trustKey(server.source, name)] = configHash(config);
    writeTrust(trust);
  }
  return getMcpServer(cwd, name);
}

export function trustMcpServer(cwd: string, name: string): McpServerInfo {
  const server = getMcpServer(cwd, name);
  if (server.origin === 'user') return server;
  const trust = readTrust();
  trust[trustKey(server.source, name)] = configHash(server.config);
  writeTrust(trust);
  return getMcpServer(cwd, name);
}

export function deleteMcpServer(cwd: string, name: string): void {
  const server = getMcpServer(cwd, name);
  if (server.origin === 'plugin') {
    throw new AssetError('A server from an installed Copilot plugin is managed by its plugin; switch it off here instead.');
  }
  if (!removeServer(server.source, name)) throw new AssetError(`That MCP server is not defined in ${server.source}.`);
  const trust = readTrust();
  delete trust[trustKey(server.source, name)];
  writeTrust(trust);
  forget('mcp', server.origin, name);
}

export function importMcpServers(input: { cwd: string; json: string; target?: 'user' | 'project' }): McpServerInfo[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(input.json);
  } catch (error) {
    throw new AssetError(`That is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new AssetError('Expected a JSON object.');
  const root = parsed as Record<string, unknown>;
  const raw = root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
    ? root.mcpServers as Record<string, unknown>
    : root;
  const names = Object.keys(raw).filter((key) => !key.startsWith('$') && key !== 'autoEnableCodemode');
  if (!names.length) throw new AssetError('No MCP servers found in that JSON.');
  const saved: McpServerInfo[] = [];
  for (const name of names) {
    const value = raw[name];
    if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
    const config = normalizeMcpServer(name, value);
    saved.push(saveMcpServer({
      cwd: input.cwd,
      name,
      config,
      target: input.target,
    }, true));
  }
  if (!saved.length) throw new AssetError('No MCP servers found in that JSON.');
  return saved;
}

/** The servers one JSON document defines: `mcpServers`, a bare map, or one server with a `name`. */
function serversInDocument(json: string): Map<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch (error) {
    throw new AssetError(`That is not valid JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new AssetError('Expected a JSON object.');
  const root = parsed as Record<string, unknown>;
  const out = new Map<string, unknown>();
  if (typeof root.name === 'string' && ('command' in root || 'url' in root)) {
    const { name, ...rest } = root;
    out.set(String(name), rest);
    return out;
  }
  const raw = root.mcpServers && typeof root.mcpServers === 'object' && !Array.isArray(root.mcpServers)
    ? root.mcpServers as Record<string, unknown>
    : root;
  for (const [name, value] of Object.entries(raw)) {
    if (name.startsWith('$') || name === 'autoEnableCodemode') continue;
    out.set(name, value);
  }
  return out;
}

/**
 * Add many MCP servers from one or several JSON documents. One bad entry never
 * stops the others: every server gets its own outcome. A later document wins over
 * an earlier one with the same name. With `dryRun` nothing is written.
 */
export function importMcpDetailed(input: {
  cwd: string;
  jsons: string[];
  target?: 'user' | 'project';
  overwrite?: boolean;
  dryRun?: boolean;
  onlyNames?: string[];
}): BulkOutcome[] {
  const target = input.target ?? 'user';
  if (target === 'project' && !input.cwd) throw new AssetError('Choose a folder before importing into it.');
  const outcomes: BulkOutcome[] = [];
  const merged = new Map<string, unknown>();
  input.jsons.forEach((json, index) => {
    try {
      for (const [name, value] of serversInDocument(json)) merged.set(name, value);
    } catch (error) {
      outcomes.push({
        name: input.jsons.length > 1 ? `document ${index + 1}` : 'JSON',
        status: 'invalid',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  });
  const only = input.onlyNames?.length ? new Set(input.onlyNames) : null;
  for (const [name, value] of merged) {
    if (only && !only.has(name)) continue;
    try {
      const config = normalizeMcpServer(name, value);
      const file = target === 'user' ? userMcpFile() : existingSource(input.cwd, 'project', name);
      const exists = name in serversOf(readRoot(file));
      if (exists && input.overwrite !== true) {
        outcomes.push({ name, status: 'conflict', description: config.description, error: `"${name}" is already configured.` });
        continue;
      }
      if (!input.dryRun) saveMcpServer({ cwd: input.cwd, name, config, target }, true);
      outcomes.push({ name, status: exists ? 'replaced' : 'added', description: config.description, path: file });
    } catch (error) {
      outcomes.push({ name, status: 'invalid', error: error instanceof Error ? error.message : String(error) });
    }
  }
  if (!outcomes.length) throw new AssetError('No MCP servers found in that JSON.');
  return outcomes;
}

/** Expand `${VAR}` in env values and headers, like PI does. */
export function expandMcpEnv(value: string): string {
  return value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, name: string) => process.env[name] ?? '');
}

function expandPluginText(value: string, lookup: (key: string) => string): string {
  return value
    .replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_match, key: string) => lookup(key))
    .replace(/\$([A-Za-z_][A-Za-z0-9_]*)/g, (_match, key: string) => lookup(key));
}

/** A plugin server's config with its folder aliases and `$VAR` environment references resolved. */
function expandPluginConfig(entry: RawEntry, config: McpServerConfig): McpServerConfig {
  const root = entry.pluginRoot ?? path.dirname(entry.source);
  const roots: Record<string, string> = { COPILOT_PLUGIN_ROOT: root, PLUGIN_ROOT: root, CLAUDE_PLUGIN_ROOT: root };
  const own = config.env ?? {};
  const resolveEnv = (value: string, seen: Set<string> = new Set()): string => expandPluginText(value, (key) => {
    if (own[key] !== undefined && !seen.has(key)) {
      seen.add(key);
      const resolved = resolveEnv(own[key], seen);
      seen.delete(key);
      return resolved;
    }
    return roots[key] ?? process.env[key] ?? '';
  });
  const expand = (value: string): string => expandPluginText(value, (key) => {
    if (roots[key] !== undefined) return roots[key];
    if (own[key] !== undefined) return resolveEnv(own[key]);
    return process.env[key] ?? '';
  });
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(own)) env[key] = expand(value);
  if (config.command) {
    for (const [key, value] of Object.entries(roots)) if (env[key] === undefined) env[key] = value;
    return {
      ...config,
      command: expand(config.command),
      args: (config.args ?? []).map(expand),
      ...(config.cwd ? { cwd: expand(config.cwd) } : {}),
      env,
    };
  }
  return {
    ...config,
    ...(config.url ? { url: expand(config.url) } : {}),
    ...(config.headers ? { headers: Object.fromEntries(Object.entries(config.headers).map(([key, value]) => [key, expand(value)])) } : {}),
  };
}

/** The server's config with plugin placeholders resolved, for testing it without starting a session. */
export function expandedMcpServerConfig(cwd: string, name: string): McpServerConfig {
  const entry = loadEntries(cwd).entries.find((candidate) => candidate.name === name);
  if (!entry) throw new AssetError(`No MCP server named "${name}" is configured here.`, 404);
  const config = infoFor(entry).config;
  return entry.origin === 'plugin' ? expandPluginConfig(entry, config) : config;
}
