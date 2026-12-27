import type { BackgroundCommand } from '@howlness/protocol';
import type { SubagentRow } from './subagentGroup';

/**
 * The side panel's Running tab (ADR-0054): the commands the open session runs in the background and the sub-agents it
 * started, as one list. What runs now comes first, oldest first, so a row does not move while the reader looks at it;
 * what ended follows, newest first.
 */
export interface WorkRow {
  /** `command:<id>` or `agent:<session id>`. */
  key: string;
  kind: 'command' | 'agent';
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
  command?: BackgroundCommand;
  agent?: SubagentRow;
}

const oneLine = (text: string): string => text.replace(/\s+/g, ' ').trim();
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

/** `activity`: the last step seen of each sub-agent, by its session id. */
export function workRows(
  commands: readonly BackgroundCommand[],
  agents: readonly SubagentRow[],
  activity: Readonly<Record<string, string>> = {},
): WorkRow[] {
  const rows: WorkRow[] = [
    ...commands.map((command): WorkRow => ({
      key: `command:${command.id}`,
      kind: 'command',
      id: command.id,
      name: command.name,
      live: command.state === 'running',
      ...commandBadge(command),
      line: command.lastLine || command.command,
      startedAt: time(command.startedAt) ?? 0,
      endedAt: time(command.endedAt),
      command,
    })),
    ...agents.map((agent): WorkRow => ({
      key: `agent:${agent.info.childId}`,
      kind: 'agent',
      id: agent.info.childId,
      name: agent.name,
      live: agent.live,
      word: agent.live && agent.mark === 'needs' ? 'needs you' : agent.badge.text,
      tone: agent.live && agent.mark === 'needs' ? 'warn' : agent.badge.tone,
      line: oneLine((agent.live ? activity[agent.info.childId] : agent.info.text) || agent.info.task),
      startedAt: time(agent.info.startedAt) ?? 0,
      endedAt: agent.live ? null : time(agent.info.endedAt),
      agent,
    })),
  ];
  return rows.sort((a, b) => {
    if (a.live !== b.live) return a.live ? -1 : 1;
    return a.live ? a.startedAt - b.startedAt : (b.endedAt ?? b.startedAt) - (a.endedAt ?? a.startedAt);
  });
}
