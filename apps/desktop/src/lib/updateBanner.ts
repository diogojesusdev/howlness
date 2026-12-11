import type { DesktopUpdateStatus } from '@howlness/protocol';

/** What the update banner says, from the launcher's status and how many sessions are working right now. */
export interface UpdateBannerText {
  title: string;
  /** Shown when applying now would stop running sessions; the button then needs a second click. */
  warning: string | null;
}

const sessions = (count: number) => (count === 1 ? '1 running session' : `${count} running sessions`);

/** Null when there is nothing to offer: not managed, nothing pending, or the user chose "Later" for this version. */
export function updateBannerText(status: DesktopUpdateStatus | null, running: number, dismissed: string | null): UpdateBannerText | null {
  if (!status?.managed || !status.pending || status.pending === dismissed) return null;
  return {
    title: `Update ready: howlness ${status.pending}`,
    warning: running > 0 ? `Restarting stops ${sessions(running)}. They resume from their saved history when howlness opens again.` : null,
  };
}
