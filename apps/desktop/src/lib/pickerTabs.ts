import type { AssetOrigin } from '@howlness/protocol';

/**
 * The three places a picker's entries come from. `installed` gathers everything that is neither this
 * folder's nor howlness's own, so a long list of installed skills cannot bury the workspace's.
 */
export type PickerTab = 'workspace' | 'howlness' | 'installed';

export const PICKER_TABS: Array<{ id: PickerTab; label: string }> = [
  { id: 'workspace', label: 'Workspace' },
  { id: 'howlness', label: 'howlness' },
  { id: 'installed', label: 'Installed' },
];

export function tabOfOrigin(origin?: AssetOrigin | null): PickerTab {
  return origin === 'project' ? 'workspace' : origin === 'builtin' ? 'howlness' : 'installed';
}

export function countByTab(items: Array<{ origin?: AssetOrigin | null }>): Record<PickerTab, number> {
  const counts: Record<PickerTab, number> = { workspace: 0, howlness: 0, installed: 0 };
  for (const item of items) counts[tabOfOrigin(item.origin)] += 1;
  return counts;
}

/**
 * The tab a picker opens on: the source of the current selection, else the tab last chosen here, else
 * the first one that has entries (Workspace, howlness, Installed). A tab with nothing in it never opens.
 */
export function openTab(counts: Record<PickerTab, number>, selectedOrigin?: AssetOrigin | null, remembered?: PickerTab | null): PickerTab {
  const selected = tabOfOrigin(selectedOrigin);
  if (selectedOrigin && counts[selected] > 0) return selected;
  if (remembered && counts[remembered] > 0) return remembered;
  return PICKER_TABS.find((tab) => counts[tab.id] > 0)?.id ?? 'workspace';
}

/** The one muted line a tab with no entries shows. */
export function emptyTabLine(kind: 'skills' | 'agents', tab: PickerTab): string {
  const noun = kind === 'agents' ? 'personas' : kind;
  if (tab === 'howlness') return `No howlness ${noun}`;
  if (tab === 'workspace') return `No ${noun} from this workspace`;
  return 'Nothing installed yet';
}
