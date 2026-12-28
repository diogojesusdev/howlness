import type { Component, Snippet } from 'svelte';
import type { Scope, SessionSummary } from '@howlness/protocol';
import type { IconName } from './icons';
import type { RailSummary } from './railSummary';
import { isWorkspaceMaster } from './orchestration';

/**
 * A generic way for a feature to group the sessions of a scope in the rail
 * (OpenSpec groups them by change). The rail never imports a feature: the
 * feature registers a grouper once at start-up, and the rail asks the
 * groupers in order; the first that returns groups wins for that scope.
 * A grouper may read Svelte state: the rail re-groups when it changes.
 */
export interface RailGroup {
  /** Stable within the scope (used for collapse state and keys). */
  key: string;
  label: string;
  /** A short line after the label (OpenSpec: the task progress). */
  hint?: string | null;
  /** The group's total spend, shown on its card (OpenSpec: every session of the change). */
  cost?: string | null;
  /** Tooltip of the header. */
  title?: string | null;
  /** The most urgent state of a session in the group (see `railSummaryState`), shown on the group's head. */
  state?: RailSummary | null;
  sessions: SessionSummary[];
  /**
   * Rendered at the top of the group, before its sessions (OpenSpec: the change's Change Master card). The rail hands
   * it its row menu and its multi-select, so the rows a lead card draws (the sessions it launched, their sub-agents)
   * tick and delete with the ordinary session rows below them.
   */
  lead?: Component<{
    scope: Scope;
    group: RailGroup;
    rowMenu?: Snippet<[SessionSummary]>;
    /** The change's own meta row (sprint id/status, Jira, + new session), drawn inside the lead banner. */
    changeMeta?: Snippet;
    /** Runs before the lead opens: a change card expands its sessions and picks its change in the OpenSpec panel. */
    onActivate?: () => void;
    selecting?: boolean;
    selectedIds?: string[];
    onPick?: (id: string, event?: MouseEvent) => void;
    onToggleSelected?: (id: string, event?: MouseEvent) => void;
  }>;
  /** Shown even with no sessions (a change that has none yet still offers its lead). */
  keepEmpty?: boolean;
  /** The change is archived: its Change Master is read-only (no stage can run). */
  leadReadOnly?: boolean;
  /** The change is archived (its card line carries the archived pill). */
  changeArchived?: boolean;
  /** The change's stage ribbon, when the feature can say where its stages stand. */
  stages?: RailStage[] | null;
  /** How a session of the group is listed: as a card (see RailRowInfo) instead of a plain row. */
  describe?: (session: SessionSummary) => RailRowInfo;
  /**
   * The group's archived sessions, newest archived first. They show under the group's own
   * "Archived" toggle instead of the scope's. Ignored when the group is not shown.
   */
  archived?: SessionSummary[];
}

/** One segment of a change group's stage ribbon (Propose, Apply, Sync, Archive) and where it stands. */
export interface RailStage {
  name: string;
  state: 'done' | 'current' | 'todo';
}

/** What a card in a group shows besides the session's own fields (the legacy tool's session card). */
export interface RailRowInfo {
  /** The name shown (default: the session's title). */
  title?: string;
  /** A coloured tag before the name; `className` is a `.ws-stage-tag` colour class, `icon` its `Icon` name. */
  tag?: { text: string; className?: string; icon?: IconName | null } | null;
  /** The status mark (`stateMark` in orchestration.ts): needs you, works, failed, finished or none. */
  dot?: 'needs' | 'running' | 'failed' | 'done' | '';
  /** The line under the name. */
  line?: { text: string; tone: '' | 'amber' | 'green' | 'red' } | null;
  /** The cost chip. */
  cost?: string | null;
  /** One line only: a job whose result matters more than its conversation. */
  compact?: boolean;
}

export type RailGrouper = (scope: Scope, sessions: SessionSummary[]) => RailGroup[] | null;

const groupers: RailGrouper[] = [];

export function addRailGrouper(grouper: RailGrouper): () => void {
  groupers.push(grouper);
  return () => {
    const index = groupers.indexOf(grouper);
    if (index >= 0) groupers.splice(index, 1);
  };
}

/** The groups for a scope's (already filtered) sessions, or null to show them as one flat list. */
export function railGroups(scope: Scope, sessions: SessionSummary[]): RailGroup[] | null {
  for (const grouper of groupers) {
    try {
      const groups = grouper(scope, sessions);
      if (groups) return groups.map((group) => ({ ...group, sessions: workspaceMastersFirst(group.sessions) }));
    } catch (error) {
      console.error('[rail] a session grouper failed', error);
    }
  }
  return null;
}

/**
 * The same sessions with the Workspace Masters moved to the top. Stable: whatever order the caller sorted
 * them in (newest first, a grouper's own order) holds among the Workspace Masters and among the rest.
 */
export function workspaceMastersFirst(sessions: SessionSummary[]): SessionSummary[] {
  return [...sessions.filter(isWorkspaceMaster), ...sessions.filter((session) => !isWorkspaceMaster(session))];
}
