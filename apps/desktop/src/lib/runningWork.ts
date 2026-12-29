import type { BackgroundCommand } from '@howlness/protocol';
import { fmtDuration } from './format';

/**
 * The side panel's Running tab (ADR-0054): the commands the open session runs in the background. What runs now comes
 * first, oldest first, so a row does not move while the reader looks at it; what ended follows, newest first. The
 * sub-agents have their own tab (`subagentsPanel.ts`, ADR-0085).
 */
export interface WorkRow {
  /** `command:<id>`. */
  key: string;
  id: string;
  name: string;
  live: boolean;
  /** One word for how it ended; empty while it runs and when it simply finished. */
  word: string;
  tone: 'ok' | 'warn' | 'err' | 'info' | '';
  /** What it is doing, or the last thing it said. */
  line: string;
  startedAt: number;
  /** Null while it runs, and when nobody saw it end. */
  endedAt: number | null;
  command: BackgroundCommand;
}

const time = (iso: string | null | undefined): number | null => {
  const at = iso ? Date.parse(iso) : Number.NaN;
  return Number.isFinite(at) ? at : null;
};

/** How a command stands, as one word and its tone. */
export function commandBadge(command: BackgroundCommand): Pick<WorkRow, 'word' | 'tone'> {
  switch (command.state) {
    case 'running': return { word: 'running', tone: 'info' };
    case 'done': return { word: 'done', tone: 'ok' };
    case 'failed': return { word: command.exitCode == null ? 'failed' : `failed · exit ${command.exitCode}`, tone: 'err' };
    case 'stopped': return { word: 'stopped', tone: '' };
    case 'interrupted': return { word: 'interrupted', tone: 'warn' };
  }
}

export function workRows(commands: readonly BackgroundCommand[]): WorkRow[] {
  const rows = commands.map((command): WorkRow => ({
    key: `command:${command.id}`,
    id: command.id,
    name: command.name,
    live: command.state === 'running',
    ...commandBadge(command),
    line: command.lastLine || command.command,
    startedAt: time(command.startedAt) ?? 0,
    endedAt: time(command.endedAt),
    command,
  }));
  return rows.sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    return a.live ? a.startedAt - b.startedAt : (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt);
  });
}

/** How long a row ran or has run, in whole seconds (tenths would flicker on a running row); '' when nobody saw it start or end. */
export function workElapsed(row: { live: boolean; startedAt: number; endedAt: number | null }, now: number): string {
  const end = row.live ? now : row.endedAt;
  if (!row.startedAt || end === null) return '';
  return fmtDuration(Math.max(1000, Math.round((end - row.startedAt) / 1000) * 1000)).replace('.0s', 's');
}
