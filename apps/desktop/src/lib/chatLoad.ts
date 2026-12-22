export type ChatLoad = 'loading' | 'failed' | 'ready';

/**
 * Where the open session's conversation stands. With no session there is nothing to wait for, and a conversation already
 * on screen (cached, or being refreshed) stays `ready` whatever its refresh does.
 */
export function chatLoadState(sessionId: string | null, loaded: boolean, failedId: string | null): ChatLoad {
  if (!sessionId || loaded) return 'ready';
  return failedId === sessionId ? 'failed' : 'loading';
}

/**
 * What was asked of the user while a chat read was out: in `now` and not in `before`. The read's answer was composed
 * before it, so replacing the lists with that answer would take the card off a turn that is waiting for it.
 */
export function askedMeanwhile<T extends { id: string }>(before: readonly T[], now: readonly T[]): T[] {
  return now.filter((item) => !before.some((known) => known.id === item.id));
}
