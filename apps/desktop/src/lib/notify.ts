import type { EngineEvent } from '@howlness/protocol';
import { desktop } from './boot';

/** Desktop notifications when the shell is available; silent in a browser. */
export async function notify(title: string, body: string): Promise<void> {
  try {
    await desktop()?.notify(title, body);
  } catch {
    // notifications are best effort
  }
}

export async function setTrayCounts(waiting: number, running: number): Promise<void> {
  try {
    desktop()?.setCounts(waiting, running);
  } catch {
    // tray is best effort
  }
}
