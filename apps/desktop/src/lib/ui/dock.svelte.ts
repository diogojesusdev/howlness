/**
 * Which panels of the side dock are open right now. Each panel (a `TabDockPanel`) reports here, and the SideDock reads
 * it to decide its width (the shared panel width while something is open, a thin column of strips when everything is
 * collapsed); the panels read it to decide how their collapsed form looks (a header row beside an open panel, a
 * full-height strip when nothing is open).
 */
export const dock = $state<{ open: Record<string, boolean> }>({ open: {} });

export function dockAnyOpen(): boolean {
  return Object.values(dock.open).some(Boolean);
}
