import type { SessionSummary } from '@howlness/protocol';

/** The fields of a shared server's session that the Workspace rail and its chat read. */
export type SharedSessionInfo = Pick<SessionSummary, 'id' | 'title' | 'backend' | 'state' | 'updatedAt' | 'archivedAt'>;

/** The shared server's sessions for the Workspace rail: unarchived, newest change first. */
export function railSharedSessions<T extends SharedSessionInfo>(sessions: readonly T[]): T[] {
  return sessions
    .filter((session) => !session.archivedAt)
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/** The provider tag shown on a shared session. */
export function sharedProviderLabel(backend: string | null | undefined): string {
  return backend === 'deepseek' ? 'DeepSeek' : 'OpenRouter';
}

/** Whether a shared session has a turn running or waiting for this PC. */
export function sharedWorking(session: Pick<SessionSummary, 'state'> | null | undefined): boolean {
  return session?.state === 'running' || session?.state === 'needs';
}
