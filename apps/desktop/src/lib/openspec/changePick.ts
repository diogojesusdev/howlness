import type { ChangeSummary } from '@howlness/protocol';

/**
 * The change a folder shows: the picked one while it still exists (open or
 * archived), else the newest open change. Shared by the rail's Change row and
 * its session groups so both always agree.
 */
export function pickedChange(pick: string | null, active: ChangeSummary[], archived: ChangeSummary[]): string | null {
  if (pick && (active.some((change) => change.id === pick) || archived.some((change) => change.id === pick))) return pick;
  return active[0]?.id ?? null;
}

/** One line for the Change row: the change and where it stands. */
export function changeLine(change: ChangeSummary): string {
  if (change.archived) return `${change.name} · archived${change.archivedOn ? ` ${change.archivedOn}` : ''}`;
  const tasks = change.tasks ? ` ${change.tasks.done}/${change.tasks.total}` : '';
  return `${change.id} · ${change.label}${tasks}`;
}

/**
 * Whether a change's group stays in the rail: the selected change's does, and
 * so does any other that waits for the user (it must not be lost behind the
 * switch). Without a selection nothing is hidden.
 */
export function groupVisible(change: string, selected: string | null, needsYou: boolean): boolean {
  return !selected || change === selected || needsYou;
}

/** The text "+ New change…" puts in the orchestrator's composer. */
export const NEW_CHANGE_PROMPT = 'Create a new OpenSpec change: ';
