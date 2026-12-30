import type {
  CopilotCliResource,
  CopilotCliResources,
  CopilotCliToggleRequest,
  CopilotCliToggleResult,
} from '@howlness/protocol';
import { listMcpServers, toggleMcpServer } from '../mcp.js';
import { scopePersistentOverride } from '../capability-scope.js';
import { isSkillPersistent, setDisabled } from '../resource-state.js';
import { allSkills, invalidateSkills, rememberCliSkills } from '../skills.js';
import type { CopilotHost } from './host.js';

/**
 * The Copilot CLI's own inventory of skills and MCP servers, and the switches on it.
 *
 * Reads and writes go through the CLI's commands (`copilot skill list --json`,
 * `copilot mcp enable <name>`), not its files: the CLI knows about plugin and
 * builtin sources that no folder scan of ours would find, and it persists the
 * change itself. Switching only enables or disables; nothing is installed or
 * deleted.
 */

const CACHE_MS = 10_000;
const cache = new Map<string, { at: number; value: CopilotCliResources }>();

export function invalidateCopilotCli(): void {
  cache.clear();
}

const SOURCE_LABELS: Record<string, string> = {
  'personal-copilot': 'Personal (~/.copilot)',
  'personal-agents': 'Personal (~/.agents)',
  'project-copilot': 'Project',
  project: 'Project',
  workspace: 'Workspace',
  user: 'User',
  builtin: 'Copilot built in',
  custom: 'Custom folders',
};

function groupLabel(source: string, plugin: string | null): string {
  if (source === 'plugin') return plugin ? `Plugin · ${plugin}` : 'Plugin';
  return SOURCE_LABELS[source] ?? (source ? source.charAt(0).toUpperCase() + source.slice(1) : 'Other');
}

function parseJson(text: string): unknown {
  const start = text.search(/[[{]/);
  if (start < 0) throw new Error('The CLI printed no JSON.');
  return JSON.parse(text.slice(start));
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value ? value : null;
}

export function parseSkillList(text: string): CopilotCliResource[] {
  const parsed = parseJson(text);
  const rows = Array.isArray(parsed) ? parsed : (parsed as { skills?: unknown }).skills;
  if (!Array.isArray(rows)) return [];
  const out: CopilotCliResource[] = [];
  for (const row of rows as Array<Record<string, unknown>>) {
    const name = str(row.name);
    if (!name) continue;
    const source = str(row.source) ?? 'other';
    const where = str(row.path);
    const plugin = source === 'plugin' ? (where?.match(/[\\/]plugins[\\/]([^\\/]+)[\\/]skills[\\/]/)?.[1] ?? null) : null;
    out.push({ name, source, group: groupLabel(source, plugin), detail: where, enabled: row.enabled !== false });
  }
  return out;
}

export function parseMcpList(text: string): CopilotCliResource[] {
  const parsed = parseJson(text) as { mcpServers?: Record<string, Record<string, unknown>> };
  const servers = parsed.mcpServers;
  if (!servers || typeof servers !== 'object') return [];
  return Object.entries(servers).map(([name, entry]) => {
    const source = str(entry.source) ?? 'other';
    const command = str(entry.command);
    const args = Array.isArray(entry.args) ? entry.args.filter((a): a is string => typeof a === 'string') : [];
    const plugin = str(entry.sourcePlugin);
    // `"disabled": true` in the definition: the CLI never starts it, whatever its switch says. Howlness sessions do
    // when the switch is on (`CopilotHost` passes it again with `--additional-mcp-config`).
    const definedOff = entry.disabled === true;
    return {
      name,
      source,
      group: groupLabel(source, plugin),
      detail: str(entry.url) ?? (command ? [command, ...args].join(' ') : null),
      enabled: entry.enabled !== false,
      ...(definedOff ? { definedOff: definedOffNote(source, plugin) } : {}),
    };
  });
}

function definedOffNote(source: string, plugin: string | null): string {
  const where = source === 'plugin' ? `the ${plugin ? `${plugin} plugin` : 'plugin'}` : 'its definition';
  return `Shipped off by ${where} ("disabled": true). When switched on, howlness sessions start it; plain Copilot CLI and app sessions still skip it.`;
}

async function runList(host: CopilotHost, args: string[], cwd: string, parse: (text: string) => CopilotCliResource[]): Promise<CopilotCliResource[]> {
  const result = await host.runCli(args, cwd || undefined);
  if (!result) throw new Error('GitHub Copilot CLI not found.');
  if (result.code !== 0) throw new Error(`copilot ${args.slice(0, 2).join(' ')} failed: ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
  return parse(result.stdout);
}

/** Marks which of the CLI's skills can be persistent, and whether they are (for `scopeId`'s workspace when given). */
export function withPersistentState(rows: CopilotCliResource[], cwd: string, scopeId: string | null): CopilotCliResource[] {
  const readable = new Map(allSkills(cwd, scopeId).filter((skill) => skill.origin === 'copilot').map((skill) => [skill.name, skill]));
  return rows.map((row) => {
    const skill = readable.get(row.name);
    if (!skill) return row;
    const inherited = isSkillPersistent('copilot', row.name);
    const override = scopePersistentOverride('copilot', row.name, scopeId);
    return {
      ...row,
      persistable: true,
      persistent: !!skill.persistent,
      ...(scopeId ? { persistentInherited: inherited, persistentOverride: override !== null } : {}),
    };
  });
}

export async function listCopilotCli(host: CopilotHost, cwd: string): Promise<CopilotCliResources> {
  const hit = cache.get(cwd);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const [skills, mcp] = await Promise.allSettled([
    runList(host, ['skill', 'list', '--json'], cwd, parseSkillList),
    runList(host, ['mcp', 'list', '--json'], cwd, parseMcpList),
  ]);
  const errors = [skills, mcp].flatMap((entry) => (entry.status === 'rejected' ? [entry.reason instanceof Error ? entry.reason.message : String(entry.reason)] : []));
  const value: CopilotCliResources = {
    available: errors.length < 2,
    error: errors.length ? errors.join(' ') : null,
    skills: skills.status === 'fulfilled' ? skills.value : [],
    mcp: mcp.status === 'fulfilled' ? mcp.value : [],
  };
  if (skills.status === 'fulfilled') rememberCliSkills(skills.value);
  if (!value.error) cache.set(cwd, { at: Date.now(), value });
  return value;
}

/** Enable or disable skills or MCP servers in the Copilot CLI, then keep howlness's own state in step. */
export async function toggleCopilotCli(host: CopilotHost, input: CopilotCliToggleRequest): Promise<CopilotCliToggleResult> {
  if (input.kind !== 'skill' && input.kind !== 'mcp') throw new Error('Unknown resource kind.');
  if (typeof input.enabled !== 'boolean') throw new Error('Say whether to enable or disable.');
  const names = [...new Set(Array.isArray(input.names) ? input.names.filter((n) => typeof n === 'string' && n) : [])];
  if (names.length === 0) throw new Error('Pick at least one resource.');
  const cwd = input.cwd ?? '';
  const listed = new Map((await listCopilotCli(host, cwd))[input.kind === 'skill' ? 'skills' : 'mcp'].map((r) => [r.name, r]));
  const result: CopilotCliToggleResult = { kind: input.kind, changed: [], failed: [] };
  for (const name of names) {
    if (!listed.has(name)) {
      result.failed.push({ name, error: 'The Copilot CLI does not list it.' });
      continue;
    }
    const error = await switchInCli(host, input.kind, name, input.enabled, cwd);
    if (error) result.failed.push({ name, error });
    else result.changed.push(name);
  }
  mirrorIntoHowlness(input.kind, result.changed, input.enabled, cwd);
  afterCliSwitch(host, input.kind, result.changed);
  return result;
}

async function switchInCli(host: CopilotHost, kind: 'skill' | 'mcp', name: string, enabled: boolean, cwd: string): Promise<string | null> {
  const run = await host.runCli([kind, enabled ? 'enable' : 'disable', name], cwd || undefined);
  if (run && run.code === 0) return null;
  return (run ? (run.stderr || run.stdout) : 'GitHub Copilot CLI not found.').trim().slice(0, 300);
}

function afterCliSwitch(host: CopilotHost, kind: 'skill' | 'mcp', changed: string[]): void {
  invalidateCopilotCli();
  if (kind === 'skill') invalidateSkills();
  // A server shipped off starts only through the override the shared process reads at start.
  if (kind === 'mcp' && changed.length) void host.refreshMcpOverride().catch(() => undefined);
}

/**
 * After howlness's own switch (`/api/resources/toggle`), apply it in the Copilot CLI too, so both tools agree:
 * entries howlness lists from `~/.copilot` (origin `copilot`), and entries only the CLI knows (plugins), which
 * howlness's switch skipped. Best effort: without the CLI, or when it refuses, howlness's switch still stands.
 */
export async function syncToggleIntoCopilot(
  host: CopilotHost,
  input: { kind: string; disabled: boolean; cwd?: string },
  result: { changed: string[]; skipped: string[] },
  origins: Map<string, string>,
): Promise<void> {
  if (input.kind !== 'skill' && input.kind !== 'mcp') return;
  const kind = input.kind;
  const cwd = input.cwd ?? '';
  const ours = result.changed.filter((id) => origins.get(id) === 'copilot');
  const unknown = result.skipped.filter((id) => !origins.has(id));
  if (!ours.length && !unknown.length) return;
  const list = await listCopilotCli(host, cwd).catch(() => null);
  if (!list) return;
  const listed = new Set((kind === 'skill' ? list.skills : list.mcp).map((row) => row.name));
  const changed: string[] = [];
  for (const name of [...ours, ...unknown]) {
    if (!listed.has(name)) continue;
    if (await switchInCli(host, kind, name, !input.disabled, cwd)) continue;
    changed.push(name);
    if (unknown.includes(name)) {
      result.skipped = result.skipped.filter((id) => id !== name);
      result.changed.push(name);
    }
  }
  mirrorIntoHowlness(kind, changed.filter((name) => unknown.includes(name)), !input.disabled, cwd);
  afterCliSwitch(host, kind, changed);
}

/** Howlness lists the same `~/.copilot` entries by itself; keep its on/off state equal to the CLI's. */
function mirrorIntoHowlness(kind: 'skill' | 'mcp', names: string[], enabled: boolean, cwd: string): void {
  if (names.length === 0) return;
  if (kind === 'skill') {
    setDisabled('skill', 'copilot', names, !enabled);
    return;
  }
  const own = new Set(listMcpServers(cwd).filter((server) => server.origin === 'copilot').map((server) => server.name));
  for (const name of names) if (own.has(name)) toggleMcpServer(cwd, name, enabled);
}
