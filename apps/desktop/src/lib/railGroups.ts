import type { Component } from 'svelte';
import type { Scope, SessionSummary } from '@howlness/protocol';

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
  /** A short line after the label (OpenSpec: the step and the task progress). */
  hint?: string | null;
  /** Tooltip of the header. */
  title?: string | null;
  /** A session of the group works or waits for the user. */
  state?: 'running' | 'needs' | null;
  sessions: SessionSummary[];
  /** Rendered at the top of the group, before its sessions (OpenSpec: the change's orchestrator card). */
  lead?: Component<{ scope: Scope; group: RailGroup }>;
  /** Shown even with no sessions (a change that has none yet still offers its lead). */
  keepEmpty?: boolean;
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
      if (groups) return groups;
    } catch (error) {
      console.error('[rail] a session grouper failed', error);
    }
  }
  return null;
}
