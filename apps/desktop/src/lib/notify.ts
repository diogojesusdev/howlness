import type { EngineEvent } from '@howlness/protocol';

/** Desktop notifications when the shell is available; silent in a browser. */
export async function notify(title: string, body: string): Promise<void> {
  try {
    if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) return;
    const { isPermissionGranted, requestPermission, sendNotification } = await import('@tauri-apps/plugin-notification');
    let granted = await isPermissionGranted();
    if (!granted) granted = (await requestPermission()) === 'granted';
    if (granted) sendNotification({ title, body });
  } catch {
    // notifications are best effort
  }
}

export async function setTrayCounts(waiting: number, running: number): Promise<void> {
  try {
    if (typeof window === 'undefined' || !window.__TAURI_INTERNALS__) return;
    const { invoke } = await import('@tauri-apps/api/core');
    await invoke('set_counts', { waiting, running });
  } catch {
    // tray is best effort
  }
}
