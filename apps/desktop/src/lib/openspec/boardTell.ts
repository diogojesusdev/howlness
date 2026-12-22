import type { SessionSummary } from '@howlness/protocol';

/**
 * Telling several changes the same thing from the All changes tab: each change's Change Master gets the message, and one
 * that is working gets it queued, as in its own chat. Pure apart from what it is given, so it is unit-tested.
 */
export interface BoardTellApi {
  /** The change's Change Master, started when it has none. */
  master(change: string): Promise<SessionSummary>;
  message(sessionId: string, text: string): Promise<unknown>;
}

/** Sends to each change in turn; one that fails does not hold the others. `failed` carries why, by change. */
export async function tellChanges(changes: string[], text: string, api: BoardTellApi): Promise<{ told: SessionSummary[]; failed: Array<{ change: string; reason: string }> }> {
  const told: SessionSummary[] = [];
  const failed: Array<{ change: string; reason: string }> = [];
  for (const change of changes) {
    try {
      const session = await api.master(change);
      await api.message(session.id, text);
      told.push(session);
    } catch (error) {
      failed.push({ change, reason: error instanceof Error ? error.message : String(error) });
    }
  }
  return { told, failed };
}
