import type { SessionUsage, SkillUse, UsageEntry } from '@howlness/protocol';

/** One skill of the session as the chip lists it: every load folded into when, how often and how it was loaded last. */
export interface SkillRow {
  name: string;
  /** `picked` was chosen for the session; `auto` is a skill the agent opened itself. */
  how: 'picked' | 'auto';
  first: string;
  last: string;
  count: number;
}

/** Newest use first. */
export function skillRows(uses: SkillUse[]): SkillRow[] {
  const rows = new Map<string, SkillRow>();
  for (const use of uses) {
    const how = use.how === 'picked' ? 'picked' : 'auto';
    const row = rows.get(use.name);
    if (!row) {
      rows.set(use.name, { name: use.name, how, first: use.at, last: use.at, count: 1 });
      continue;
    }
    row.count += 1;
    if (Date.parse(use.at) < Date.parse(row.first)) row.first = use.at;
    if (Date.parse(use.at) >= Date.parse(row.last)) { row.last = use.at; row.how = how; }
  }
  return [...rows.values()].sort((a, b) => Date.parse(b.last) - Date.parse(a.last));
}

/** Newest use first. */
export const entryRows = (entries: UsageEntry[]): UsageEntry[] =>
  [...entries].sort((a, b) => Date.parse(b.last) - Date.parse(a.last));

/** How many distinct things the session used: what the chip counts. */
export function usageTotal(usage: Pick<SessionUsage, 'skills' | 'cli' | 'mcp'>): number {
  return new Set(usage.skills.map((use) => use.name)).size + new Set(usage.cli.map((entry) => entry.name)).size + new Set(usage.mcp.map((entry) => entry.name)).size;
}

/** The chip's count from the session summary alone, before the detail is loaded. */
export const summaryUsageTotal = (session: { skillsUsed?: string[]; cliUsed?: string[]; mcpUsed?: string[] }): number =>
  (session.skillsUsed?.length ?? 0) + (session.cliUsed?.length ?? 0) + (session.mcpUsed?.length ?? 0);
