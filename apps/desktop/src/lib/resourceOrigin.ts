import type { AssetOrigin, McpOrigin, SettingsSection } from '@howlness/protocol';

/** The kinds of resource a session usage row can point at. */
export type UsageKind = 'skill' | 'cli' | 'mcp';

/** A Customize tab and the entry in it a usage row opens. */
export interface UsageDestination {
  section: SettingsSection;
  name: string;
}

/**
 * What Customize labels as the source of a resource: one wording for the usage chip, Configure's lists and its
 * Copilot plugin detection. `origin` is the scanned origin; `source`, `path` and `group` add the finer location
 * (project folder, plugin name) when the caller has it.
 */
export interface ResourceOriginInput {
  kind: 'skill' | 'agent' | 'mcp' | 'cli';
  origin?: AssetOrigin | McpOrigin | null;
  /** A skill's source label (`.github/skills`, `~/.agents/skills`), or an MCP server's definition file. */
  source?: string | null;
  path?: string | null;
  /** The Copilot CLI's group (`Plugin · token-core`, `Copilot built in`, ...). */
  group?: string | null;
  /** Set on an MCP server installed from a howlness preset. */
  preset?: string | null;
  /** A user copy or edit of a howlness resource. */
  overridesBuiltin?: boolean;
}

/** `Plugin · name` for a file inside an installed Copilot plugin, else null. */
export function pluginOf(file?: string | null): string | null {
  const name = /[\\/]installed-plugins[\\/][^\\/]+[\\/]([^\\/]+)[\\/]/.exec(file ?? '')?.[1];
  return name ? `Plugin · ${name}` : null;
}

function pluginName(file?: string | null, group?: string | null): string | null {
  const fromFile = pluginOf(file)?.replace(/^Plugin · /, '');
  if (fromFile) return fromFile;
  const fromGroup = /^Plugin\s*·\s*(.+)$/.exec((group ?? '').trim())?.[1]?.trim();
  return fromGroup || null;
}

/** The source wording shared by the usage chip and Configure, or null when the origin is unknown. */
export function resourceOrigin(resource: ResourceOriginInput): string | null {
  const { kind, origin } = resource;
  if (kind === 'cli') return origin === 'builtin' ? 'Howlness' : null;
  if (kind === 'mcp' && resource.preset) return 'Howlness';
  if (resource.overridesBuiltin) return 'Howlness';
  if (origin === 'builtin') return 'Howlness';
  if (origin === 'user') {
    if (kind === 'skill') {
      const source = resource.source?.trim();
      return source && source !== 'Your library' ? source : 'Your library';
    }
    return 'Your library';
  }
  if (origin === 'project') {
    if (kind === 'mcp') return 'Workspace';
    return resource.source?.trim() || (kind === 'skill' ? '.github/skills' : '.github/agents');
  }
  if (origin === 'copilot') {
    const plugin = pluginName(resource.path, resource.group);
    return plugin ? `Copilot plugin · ${plugin}` : 'Copilot';
  }
  if (origin === 'plugin') {
    const plugin = pluginName(resource.source ?? resource.path, resource.group);
    return plugin ? `Copilot plugin · ${plugin}` : 'Copilot plugin';
  }
  return null;
}

/** The CLI tools howlness gates, as recorded in session usage. */
const CLI_TOOL_IDS = new Set(['kubectl', 'aws', 'gh', 'git']);

/**
 * The Customize tab and entry a session usage row opens. A CLI tool is only a destination when it is one howlness
 * gates; a skill or MCP server is only a destination when the caller still finds it listed.
 */
export function usageDestination(kind: UsageKind, name: string): UsageDestination | null {
  const trimmed = name.trim();
  if (!trimmed) return null;
  if (kind === 'skill') return { section: 'skills', name: trimmed };
  if (kind === 'mcp') return { section: 'mcp', name: trimmed };
  const id = trimmed.toLowerCase();
  return CLI_TOOL_IDS.has(id) ? { section: 'cli', name: id } : null;
}
