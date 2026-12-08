/** Shared shapes for the UI-testing tools (no DOM types, safe on both sides). */

export interface AppTarget {
  url: string;
  source: 'argument' | 'run-report' | 'probe';
  note?: string;
}

export type ConsoleLevel = 'error' | 'warning' | 'info' | 'log' | 'debug';

export interface UiLogEntry {
  kind: 'console' | 'pageerror' | 'requestfailed' | 'http';
  level: ConsoleLevel;
  /** One line, already collapsed. */
  text: string;
  at: string;
}

export interface SnapshotNode {
  ref: string | null;
  role: string;
  name: string;
  value?: string;
  checked?: boolean;
  disabled?: boolean;
  expanded?: boolean;
  level?: number;
  href?: string;
  placeholder?: string;
}

export interface RawSnapshot {
  url: string;
  title: string;
  width: number;
  height: number;
  nodes: SnapshotNode[];
  /** How many visible-but-skipped elements the walk saw (iframes, canvases). */
  skipped: number;
  truncated: boolean;
}

export interface SnapshotOptions {
  /** Include paragraphs, list items, table cells and code blocks. */
  full: boolean;
  /** Stop after this many nodes. */
  maxNodes: number;
}

export interface UiPageInfo {
  url: string;
  title: string;
  width: number;
  height: number;
}

export interface UiActResult {
  ok: boolean;
  action: string;
  description: string;
  url: string;
  title: string;
  navigated: boolean;
}
