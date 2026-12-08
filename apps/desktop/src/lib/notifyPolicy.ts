export interface NotifyContext {
  /** The window has focus. */
  focused: boolean;
  /** The document is visible (not minimised / hidden behind another tab). */
  visible: boolean;
  /** The session the user is looking at, if any. */
  activeSessionId: string | null;
  /** The session the event is about. */
  sessionId: string;
}

/**
 * Desktop notifications should not fire for the session the user is already
 * looking at in a focused window. Everything else notifies.
 */
export function shouldNotify({ focused, visible, activeSessionId, sessionId }: NotifyContext): boolean {
  const watching = focused && visible && activeSessionId === sessionId;
  return !watching;
}
