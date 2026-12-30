/**
 * The source tabs every Customize list (and a workspace's Capabilities) shows, in one order: Howlness first, then the
 * user's own library, the workspace, and Copilot's personal, plugin and built-in groups. A resource lands in exactly one.
 */

export interface SourceTab {
  id: string;
  label: string;
  rank: number;
}

export interface Sourced {
  origin: string;
  /** A user copy of a howlness resource: listed under Howlness, marked edited. */
  overridesBuiltin?: boolean;
  /** Installed from a howlness preset (MCP servers). */
  howlness?: boolean;
  /** The Copilot CLI's group label (`Personal (~/.copilot)`, `Plugin · x`, `Copilot built in`), or a plugin name. */
  group?: string;
}

export const HOWLNESS_TAB: SourceTab = { id: 'howlness', label: 'Howlness', rank: 0 };
const USER_TAB: SourceTab = { id: 'user', label: 'Your library', rank: 1 };
const PROJECT_TAB: SourceTab = { id: 'project', label: 'Workspace', rank: 2 };

export function sourceOf(item: Sourced): SourceTab {
  if (item.origin === 'builtin' || item.overridesBuiltin || item.howlness) return HOWLNESS_TAB;
  if (item.origin === 'user') return USER_TAB;
  if (item.origin === 'project') return PROJECT_TAB;
  if (item.origin === 'plugin') {
    const group = !item.group ? 'Plugin' : item.group.startsWith('Plugin') ? item.group : `Plugin · ${item.group}`;
    return { id: `copilot:${group}`, label: group, rank: 4 };
  }
  const group = item.group ?? '';
  if (group === 'Project' || group === 'Workspace') return PROJECT_TAB;
  if (group.startsWith('Plugin')) return { id: `copilot:${group}`, label: group, rank: 4 };
  if (group === 'Copilot built in') return { id: 'copilot:builtin', label: group, rank: 5 };
  if (!group || group === 'Personal (~/.copilot)') return { id: 'copilot:personal', label: 'Copilot Personal', rank: 3 };
  return { id: `copilot:${group}`, label: `Copilot · ${group}`, rank: 3 };
}

/** The tabs that have resources, in order, each counting the resources in `visible` (what a filter keeps). */
export function sourceTabs<T extends Sourced>(items: readonly T[], visible: readonly T[], of: (item: T) => SourceTab = sourceOf): Array<SourceTab & { count: number }> {
  const tabs = new Map<string, SourceTab & { count: number }>();
  for (const item of items) {
    const tab = of(item);
    if (!tabs.has(tab.id)) tabs.set(tab.id, { ...tab, count: 0 });
  }
  for (const item of visible) {
    const tab = tabs.get(of(item).id);
    if (tab) tab.count += 1;
  }
  return [...tabs.values()].sort((a, b) => a.rank - b.rank || a.label.localeCompare(b.label));
}

/** A path compared without case, separator or a trailing `SKILL.md`, so a skill folder and its file are one. */
export function pathKey(file: string | null | undefined): string {
  return (file ?? '').replace(/\//g, '\\').replace(/\\SKILL\.md$/i, '').replace(/\\+$/, '').toLowerCase();
}

/** The Copilot CLI's rows that are not already listed (a skill howlness also reads from the same folder). */
export function unlistedCliRows<T extends { detail: string | null }>(rows: readonly T[], listedPaths: ReadonlyArray<string | null | undefined>): T[] {
  const listed = new Set(listedPaths.map(pathKey).filter(Boolean));
  return rows.filter((row) => !row.detail || !listed.has(pathKey(row.detail)));
}
