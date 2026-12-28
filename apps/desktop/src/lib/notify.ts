import type { DesktopAttention, EngineEvent, NotificationRef } from '@howlness/protocol';
import { desktop } from './boot';

/** Desktop notifications when the shell is available; silent in a browser. */
export async function notify(title: string, body: string, ref: NotificationRef | null = null): Promise<void> {
  try {
    await desktop()?.notify(title, body, ref);
  } catch {
    // notifications are best effort
  }
}

/** The session a notification's click should open; nothing when the session is not there any more. */
export function notificationRef(session: { id: string; scopeId: string } | null | undefined): NotificationRef | null {
  return session ? { scopeId: session.scopeId, sessionId: session.id } : null;
}

/** Follows a clicked notification into its session; one that no longer exists is ignored. */
export function openNotification(target: { session(id: string): unknown; openSession(scopeId: string, sessionId: string): Promise<void> }, ref: NotificationRef): void {
  if (!target.session(ref.sessionId)) return;
  void target.openSession(ref.scopeId, ref.sessionId);
}

export async function setAttention(attention: DesktopAttention): Promise<void> {
  try {
    desktop()?.setAttention(attention);
  } catch {
    // the tray tooltip and the icon marks are best effort
  }
}
