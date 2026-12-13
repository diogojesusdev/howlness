/**
 * Whether the OpenSpec progress column is open, remembered per repo or folder on this machine.
 *
 * The column is open by default and only closed once the user collapses it there ("visible by default until the user
 * decides to collapse it, from that point on it follows the last preference"). The key carries a version on purpose:
 * builds before it stored `howlness.openspec.panel.collapsed.<scopeId>`, where a `1` could end up on a workspace the
 * user had never collapsed (and was then applied on every visit). A new key makes every workspace show the column
 * open once; from then on the user's own toggles are remembered under it, per workspace. The old key is not migrated
 * and not deleted — the point of the version is a fresh start, so leaving it alone is exactly right.
 */
const PREFIX = 'howlness.openspec.panel.collapsed.v2.';

/** The key this machine remembers the column's state under for one repo or folder. */
export const panelCollapsedKey = (scopeId: string): string => `${PREFIX}${scopeId}`;

/** Open, unless this machine remembers the user collapsing the column in that workspace. */
export function readPanelCollapsed(scopeId: string): boolean {
  try {
    return localStorage.getItem(panelCollapsedKey(scopeId)) === '1';
  } catch {
    return false;
  }
}

/** Remembers the column's state for one repo or folder ('1' collapsed, '0' open). */
export function writePanelCollapsed(scopeId: string, collapsed: boolean): void {
  try {
    localStorage.setItem(panelCollapsedKey(scopeId), collapsed ? '1' : '0');
  } catch {
    // Storage can be unavailable (a locked profile): the column still follows the user for this visit.
  }
}
