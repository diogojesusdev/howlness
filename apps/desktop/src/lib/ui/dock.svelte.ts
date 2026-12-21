/**
 * Which panels of a side dock are open right now. Each panel (a `TabDockPanel`) reports here, and its SideDock reads
 * it to decide its width (the shared panel width while something is open, a thin column of strips when everything is
 * collapsed); the panels read it to decide how their collapsed form looks (a header row beside an open panel, a
 * full-height strip when nothing is open). Pages stay mounted while hidden, so each dock is a `group` of its own: a
 * panel open in one page never widens the dock of another.
 */
import { getContext, setContext } from 'svelte';

export const dock = $state<{ open: Record<string, Record<string, boolean>> }>({ open: {} });

const KEY = 'howlness-dock-group';
export const DEFAULT_DOCK = 'session';

/** Called by a SideDock: the panels inside it report to this group. */
export const provideDockGroup = (group: string): void => { setContext(KEY, group); };
/** The group of the SideDock around the calling component. */
export const dockGroup = (): string => getContext<string | undefined>(KEY) ?? DEFAULT_DOCK;

export function setDockOpen(group: string, id: string, open: boolean): void {
  dock.open[group] ??= {};
  dock.open[group]![id] = open;
}

export function clearDockPanel(group: string, id: string): void {
  if (dock.open[group]) delete dock.open[group]![id];
}

export function dockAnyOpen(group: string): boolean {
  return Object.values(dock.open[group] ?? {}).some(Boolean);
}
