/**
 * The side panel beside the chat: which tabs it has, which one is showing and whether it is open, remembered per repo
 * or folder on this machine.
 *
 * One panel replaced the two stacked ones (the OpenSpec column and Session artifacts), so it remembers the pair in one
 * value under a versioned key. The version is on purpose, exactly as `openspec/panelState` had it: the state the
 * OpenSpec progress column kept under `howlness.openspec.panel.collapsed.v2.<scopeId>` is read once and written here,
 * so a workspace the user had collapsed does not come back open, while everything else starts from the defaults
 * (open, on the default tab).
 */
export type PanelTab = 'openspec' | 'graph' | 'artifacts' | 'cost' | 'side' | 'subagents' | 'running';

/** Which tabs a workspace and its open session give the panel. */
export interface PanelLayout {
  /** The workspace is an OpenSpec root. */
  openspec: boolean;
  /** This session has something for the artifacts tab: its own artifacts, or one opened here from a link (ADR-0049). */
  artifacts: boolean;
  /** The user opened this session's Cost breakdown (it is there on request only, ADR-0115). */
  cost?: boolean;
  /** This session has a side chat, a discardable conversation beside it (ADR-0058). */
  side?: boolean;
  /** This session started, or Copilot ran in it, at least one sub-agent (ADR-0085). */
  subagents?: boolean;
  /** This session runs, or ran, a background command (ADR-0054, ADR-0085). */
  running: boolean;
}

/**
 * The tabs to show, in order: OpenSpec Overview first (an OpenSpec workspace: one change drawn as a branch per code repo;
 * ADR-0098), then the session artifacts when this session has something for that tab, then Sub-agents when it has any, then Running when it has background commands (ADR-0085).
 * A plain folder with none of it has no tabs, so the panel (and its column) is
 * not there at all and the chat takes the width (ADR-0049).
 *
 * The old OpenSpec progress tab is gone: the graph took over from it (ADR-0037). A tab saved as 'openspec' in the user's
 * state resolves to the default (`resolveTab` drops a pick the workspace no longer has).
 */
export function panelTabs(layout: PanelLayout): PanelTab[] {
  const tabs: PanelTab[] = layout.openspec ? ['graph'] : [];
  if (layout.artifacts) tabs.push('artifacts');
  if (layout.cost) tabs.push('cost');
  if (layout.side) tabs.push('side');
  if (layout.subagents) tabs.push('subagents');
  if (layout.running) tabs.push('running');
  return tabs;
}

/** The tab shown when this workspace has none picked: the first one there is, OpenSpec Overview in an OpenSpec workspace (ADR-0098). */
export function defaultTab(tabs: PanelTab[]): PanelTab | null {
  return tabs[0] ?? null;
}

/**
 * The tab to show right now: the one the user picked here while it still exists, else the default. Null when nothing
 * is left, and the panel (with the column around it) goes away.
 */
export function resolveTab(tabs: PanelTab[], picked: PanelTab | null | undefined): PanelTab | null {
  if (picked && tabs.includes(picked)) return picked;
  return defaultTab(tabs);
}

/** What one workspace remembers about its side panel. */
export interface PanelState {
  /** Open until the user collapses it there. */
  open: boolean;
  /** The tab the user picked, or null for the default. */
  tab: PanelTab | null;
}

const PREFIX = 'howlness.rightPanel.v4.';
/** The key before v4: only whether the panel was open is taken over, the tab was the old default. */
const V3_PREFIX = 'howlness.rightPanel.v3.';
/** What the OpenSpec progress column alone used to keep: '1' collapsed, '0' open. */
const LEGACY_PREFIX = 'howlness.openspec.panel.collapsed.v2.';

/** The key this machine remembers the side panel under for one repo or folder. */
export const panelKey = (scopeId: string): string => `${PREFIX}${scopeId}`;
export const legacyPanelKey = (scopeId: string): string => `${LEGACY_PREFIX}${scopeId}`;

const OPEN: PanelState = { open: true, tab: null };

const isTab = (value: unknown): value is PanelTab => value === 'openspec' || value === 'graph' || value === 'artifacts' || value === 'cost' || value === 'side' || value === 'subagents' || value === 'running';

/** A stored value, without trusting it: anything unreadable falls back to the defaults. */
function parse(raw: string | null): PanelState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const { open, tab } = parsed as { open?: unknown; tab?: unknown };
    return { open: open !== false, tab: isTab(tab) ? tab : null };
  } catch {
    return null;
  }
}

/** Whether this machine remembers the user collapsing anything here, from the key the OpenSpec column used. */
function readLegacyCollapsed(scopeId: string): boolean | null {
  try {
    const raw = localStorage.getItem(legacyPanelKey(scopeId));
    if (raw === '1') return true;
    if (raw === '0') return false;
    return null;
  } catch {
    return null;
  }
}

function readV3(scopeId: string): PanelState | null {
  try {
    const known = parse(localStorage.getItem(`${V3_PREFIX}${scopeId}`));
    return known && { open: known.open, tab: known.tab === 'graph' || known.tab === 'openspec' ? null : known.tab };
  } catch {
    return null;
  }
}

/**
 * What this workspace's panel is: open on anything this machine has never remembered, and the open state the OpenSpec
 * progress column remembered under its own key — migrated here once, so that a collapse is not silently forgotten.
 */
export function readPanelState(scopeId: string): PanelState {
  let raw: string | null = null;
  try {
    raw = localStorage.getItem(panelKey(scopeId));
  } catch {
    return OPEN;
  }
  const remembered = parse(raw);
  if (remembered) return remembered;
  const before = readV3(scopeId);
  if (before) {
    writePanelState(scopeId, before);
    return before;
  }
  const collapsed = readLegacyCollapsed(scopeId);
  if (collapsed === null) return OPEN;
  const state: PanelState = { open: !collapsed, tab: null };
  writePanelState(scopeId, state);
  return state;
}

/** Remembers the panel's open state and its tab together, for one repo or folder. */
export function writePanelState(scopeId: string, state: PanelState): void {
  try {
    localStorage.setItem(panelKey(scopeId), JSON.stringify({ open: state.open, tab: state.tab }));
  } catch {
    // Storage can be unavailable (a locked profile): the panel still follows the user for this visit.
  }
}
