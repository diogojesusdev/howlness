import { Menu, Tray, nativeImage } from 'electron';
import type { DesktopAttention } from '@howlness/protocol';
import { trayIconSize, trayLabel } from './logic.js';

export interface TrayActions {
  iconPath: string;
  show: () => void;
  restartHarness: () => void;
  openDataFolder: () => void;
  quit: () => void;
}

/**
 * Tray icon: left click shows the window, right click opens the menu (Electron
 * does that itself once a context menu is set, so the Rust-era workaround for
 * "a right click also focused the window" is not needed).
 */
export function createTray(actions: TrayActions): { setAttention: (attention: DesktopAttention) => void; destroy: () => void } | null {
  let tray: Tray;
  try {
    const icon = nativeImage.createFromPath(actions.iconPath);
    const size = trayIconSize(process.platform);
    tray = new Tray(icon.isEmpty() ? nativeImage.createEmpty() : size ? icon.resize({ width: size, height: size, quality: 'best' }) : icon);
  } catch (error) {
    // No notification area (a bare Linux session, a test run): the app still works without it.
    console.error(`[howlness] tray unavailable: ${error instanceof Error ? error.message : String(error)}`);
    return null;
  }
  tray.setToolTip(trayLabel(0, 0));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Show howlness', click: actions.show },
    { label: 'Restart harness', click: actions.restartHarness },
    { label: 'Open data folder', click: actions.openDataFolder },
    { label: 'Quit', click: actions.quit },
  ]));
  tray.on('click', actions.show);
  return {
    setAttention: ({ waiting, running, unread }) => tray.setToolTip(trayLabel(waiting, running, unread)),
    destroy: () => tray.destroy(),
  };
}
