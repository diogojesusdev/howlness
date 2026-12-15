import type { ChangeSummary } from '@howlness/protocol';

/**
 * The change a folder shows in the OpenSpec panel: the picked one while it still
 * exists (open or archived), else the newest open change. The rail's change groups
 * pick it (a header click), and so does opening a session of another change.
 */
export function pickedChange(pick: string | null, active: ChangeSummary[], archived: ChangeSummary[]): string | null {
  if (pick && (active.some((change) => change.id === pick) || archived.some((change) => change.id === pick))) return pick;
  return active[0]?.id ?? null;
}

/** The text "+ New change…" puts in the orchestrator's composer. */
export const NEW_CHANGE_PROMPT = 'Create a new OpenSpec change: ';
