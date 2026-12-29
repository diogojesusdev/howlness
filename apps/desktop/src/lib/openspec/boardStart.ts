import type { SessionSummary, StageNext } from '@howlness/protocol';
import type { BoardRow } from './board';

/**
 * Starting next steps from the All changes tab, one row or several ticked ones, with the prompt the engine composes and
 * without leaving the session on screen. Pure apart from what it is given, so the refusals are unit-tested.
 */
export interface BoardStartApi {
  /** Starts one stage with its composed prompt. */
  stage(change: string, stage: string): Promise<SessionSummary>;
  /** Starts code checks: they run one after another in the change. */
  checks(change: string, names: string[]): Promise<{ started: SessionSummary[]; refused: Array<{ name: string; reason: string }> }>;
}

/** Why several changes started together need care: only those without a checkout of their own share the folder. Null for one. */
export const sharedCheckoutNote = (rows: ReadonlyArray<Pick<BoardRow, 'ownFolder'>>): string | null => (rows.filter((row) => !row.ownFolder).length > 1
  ? 'These changes share one specs folder and each has its own branch: a session that switches the branch switches it for the others too.'
  : null);

export const canStart = (row: Pick<BoardRow, 'group' | 'next'>): boolean => row.group === 'ready' && !!row.next?.enabled;

/** Starts one change's next step. Throws with the engine's reason when nothing started. */
export async function startNextOf(change: string, next: StageNext, api: BoardStartApi): Promise<SessionSummary[]> {
  if (!next.checks) return [await api.stage(change, next.name)];
  const { started, refused } = await api.checks(change, next.checks);
  if (!started.length) throw new Error(refused.map((item) => `${item.name}: ${item.reason}`).join('; ') || 'No check could start.');
  return started;
}

/**
 * Starts every row in turn; one that is refused does not hold the others. `failed` carries why, by change, and `onStep`
 * hears after each row how many are done and what it started, since a row can take seconds.
 */
export async function startRows(rows: BoardRow[], api: BoardStartApi, onStep?: (done: number, sessions: SessionSummary[]) => void): Promise<{ started: SessionSummary[]; failed: Array<{ id: string; change: string; reason: string }> }> {
  const started: SessionSummary[] = [];
  const failed: Array<{ id: string; change: string; reason: string }> = [];
  for (const [index, row] of rows.entries()) {
    let sessions: SessionSummary[] = [];
    try {
      if (!canStart(row)) throw new Error('its next step can no longer start');
      sessions = await startNextOf(row.id, row.next!, api);
      started.push(...sessions);
    } catch (error) {
      failed.push({ id: row.id, change: row.name, reason: error instanceof Error ? error.message : String(error) });
    }
    onStep?.(index + 1, sessions);
  }
  return { started, failed };
}
