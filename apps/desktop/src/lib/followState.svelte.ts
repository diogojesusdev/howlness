import { followFor, withFollow } from './chatScroll';

/**
 * Each thread's follow flag for as long as the app runs: leaving a session you had scrolled up in and coming back
 * keeps it where you were, instead of pulling it to the bottom again. Sessions nobody touched are not stored.
 */
let flags = $state<Record<string, boolean>>({});

/** Whether the open thread follows the agent's newest output (the session's own flag, following until set). */
export function followsSession(sessionId: string | null): boolean {
  return followFor(flags, sessionId);
}

/** Records what the reader did to this thread's follow flag, for when they come back to it. */
export function rememberFollow(sessionId: string | null, follow: boolean): void {
  if (!sessionId) return;
  flags = withFollow(flags, sessionId, follow);
}
