export interface NotifyContext {
  /** The window has focus. */
  focused: boolean;
  /** The document is visible (not minimised / hidden behind another tab). */
  visible: boolean;
  /** The session the user is looking at, if any. */
  activeSessionId: string | null;
  /** The session the event is about. */
  sessionId: string;
  /** The session is a hidden run of an agentic hook (Auto approval, `Hook · …`): the user never opens it. */
  hidden?: boolean;
}

/**
 * Desktop notifications should not fire for the session the user is already
 * looking at in a focused window, nor for a hidden hook run. Everything else notifies.
 */
export function shouldNotify({ focused, visible, activeSessionId, sessionId, hidden }: NotifyContext): boolean {
  if (hidden) return false;
  const watching = focused && visible && activeSessionId === sessionId;
  return !watching;
}
