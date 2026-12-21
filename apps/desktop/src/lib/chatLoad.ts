export type ChatLoad = 'loading' | 'failed' | 'ready';

/**
 * Where the open session's conversation stands. With no session there is nothing to wait for, and a conversation already
 * on screen (cached, or being refreshed) stays `ready` whatever its refresh does.
 */
export function chatLoadState(sessionId: string | null, loaded: boolean, failedId: string | null): ChatLoad {
  if (!sessionId || loaded) return 'ready';
  return failedId === sessionId ? 'failed' : 'loading';
}
