import type {
  CopilotCliResource,
  CopilotCliResources,
  CopilotCliToggleRequest,
  CopilotCliToggleResult,
} from '@howlness/protocol';
import { listMcpServers, toggleMcpServer } from '../mcp.js';
import { setDisabled } from '../resource-state.js';
import { invalidateSkills } from '../skills.js';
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
    // The CLI reports `enabled` from its own switch, but a server its definition marks `"disabled": true` never starts.
    const blocked = entry.disabled === true;
    return {
      name,
      source,
      group: groupLabel(source, plugin),
      detail: str(entry.url) ?? (command ? [command, ...args].join(' ') : null),
      enabled: entry.enabled !== false && !blocked,
      ...(blocked ? { blockedBy: blockedReason(source, plugin) } : {}),
    };
  });
}

function blockedReason(source: string, plugin: string | null): string {
  const where = source === 'plugin' ? `the ${plugin ? `${plugin} plugin's` : 'plugin\'s'} .mcp.json` : 'its definition';
  return `${where} sets "disabled": true, which wins over the switch: the Copilot CLI never starts it. Set it to false there and start a new session.`;
}

async function runList(host: CopilotHost, args: string[], cwd: string, parse: (text: string) => CopilotCliResource[]): Promise<CopilotCliResource[]> {
  const result = await host.runCli(args, cwd || undefined);
  if (!result) throw new Error('GitHub Copilot CLI not found.');
  if (result.code !== 0) throw new Error(`copilot ${args.slice(0, 2).join(' ')} failed: ${(result.stderr || result.stdout).trim().slice(0, 300)}`);
  return parse(result.stdout);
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
  const verb = input.enabled ? 'enable' : 'disable';
  for (const name of names) {
    const row = listed.get(name);
    if (!row) {
      result.failed.push({ name, error: 'The Copilot CLI does not list it.' });
      continue;
    }
    if (input.enabled && row.blockedBy) {
      result.failed.push({ name, error: `Not switched on: ${row.blockedBy}` });
      continue;
    }
    const run = await host.runCli([input.kind, verb, name], cwd || undefined);
    if (!run || run.code !== 0) {
      result.failed.push({ name, error: (run ? (run.stderr || run.stdout) : 'GitHub Copilot CLI not found.').trim().slice(0, 300) });
      continue;
    }
    result.changed.push(name);
  }
  mirrorIntoHowlness(input.kind, result.changed, input.enabled, cwd);
  invalidateCopilotCli();
  if (input.kind === 'skill') invalidateSkills();
  return result;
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
