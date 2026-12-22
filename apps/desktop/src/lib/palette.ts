import type { IconName } from './icons';

/** One thing the search (Ctrl K) can open or do. */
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
