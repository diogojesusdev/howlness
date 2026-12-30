import type { SessionTrackerGoal } from '@howlness/protocol';
import type { IconName } from './icons';

/** One thing the search (Ctrl P) can open or do. */
export interface PaletteItem {
  id: string;
  group: 'Do' | 'Sessions' | 'Workspaces' | 'Go to' | 'Settings';
  label: string;
  /** Quiet text after the label: the workspace of a session, the keys of an action. */
  detail?: string;
  icon: IconName;
  /** More words that find it. */
  words?: string;
  run: () => void;
}

/** Items whose label, detail and words contain every typed word; a label that starts with the text comes first. */
export function searchPalette(items: readonly PaletteItem[], query: string, perGroup = 8): PaletteItem[] {
  const text = query.trim().toLowerCase();
  const words = text.split(/\s+/).filter(Boolean);
  const hits = items
    .map((item, index) => ({ item, index, label: item.label.toLowerCase(), all: `${item.label} ${item.detail ?? ''} ${item.words ?? ''}`.toLowerCase() }))
    .filter((entry) => words.every((word) => entry.all.includes(word)))
    .map((entry) => ({ ...entry, rank: !text ? 0 : entry.label.startsWith(text) ? 0 : words.every((word) => entry.label.includes(word)) ? 1 : 2 }));
  const best = new Map<string, number>();
  for (const hit of hits) best.set(hit.item.group, Math.min(best.get(hit.item.group) ?? 9, hit.rank));
  const groups = [...new Set(items.map((item) => item.group))];
  hits.sort((a, b) => (best.get(a.item.group)! - best.get(b.item.group)!) || (groups.indexOf(a.item.group) - groups.indexOf(b.item.group)) || (a.rank - b.rank) || (a.index - b.index));
  const taken = new Map<string, number>();
  return hits.filter((hit) => {
    const count = taken.get(hit.item.group) ?? 0;
    taken.set(hit.item.group, count + 1);
    return count < perGroup;
  }).map((hit) => hit.item);
}

/** How a Session Tracker goal is marked: it takes the strongest mark of its sessions (needs > working > failed > done). */
export type GoalMark = 'needs' | 'running' | 'failed' | 'done' | '';

export function goalMark(marks: readonly GoalMark[]): GoalMark {
  if (marks.includes('needs')) return 'needs';
  if (marks.includes('running')) return 'running';
  if (marks.includes('failed')) return 'failed';
  if (marks.includes('done')) return 'done';
  return '';
}

/** The tracker's goal and subgroup labels as extra search words for each session it grouped (design T10). */
export function trackerSearchWords(goals: readonly SessionTrackerGoal[]): Map<string, string> {
  const words = new Map<string, string>();
  for (const goal of goals) {
    const labels = [goal.label, ...(goal.subgroups ?? []).map((subgroup) => subgroup.label)].filter(Boolean).join(' ');
    if (!labels) continue;
    for (const id of goal.sessionIds) {
      const prior = words.get(id);
      words.set(id, prior ? `${prior} ${labels}` : labels);
    }
  }
  return words;
}
