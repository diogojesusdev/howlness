import { app, nativeImage, type BrowserWindow } from 'electron';
import type { DesktopAttention } from '@howlness/protocol';
import { planBadge, renderOverlay } from './attention.js';

/**
 * Applies the attention numbers to the taskbar button (Windows), the Dock icon (macOS) or the launcher (Linux). The
 * page sends the numbers whenever one changes; the last ones are kept so a window that is shown again gets them back
 * (Windows drops a button's overlay and progress when the window is hidden to the tray).
 */
export function createAttentionBadge(window: () => BrowserWindow | null, platform: string = process.platform): {
  set: (attention: DesktopAttention) => void;
  reapply: () => void;
} {
  let last: DesktopAttention = { running: 0, waiting: 0, unread: 0 };
  let applied = '';

  const apply = (force: boolean): void => {
    const key = JSON.stringify(last);
    if (!force && key === applied) return;
    const win = window();
    const live = win && !win.isDestroyed() ? win : null;
    // The Windows marks hang on the window: with none yet, keep waiting for the next call or the window's show.
    if (platform === 'win32' && !live) return;
    applied = key;
    const plan = planBadge(platform, last);
    try {
      if (platform === 'win32' && live) {
        const overlay = plan.overlay ? renderOverlay(plan.overlay.kind, plan.overlay.text) : null;
        live.setOverlayIcon(
          overlay ? nativeImage.createFromBitmap(overlay.bitmap, { width: overlay.width, height: overlay.height }) : null,
          plan.description,
        );
      }
      if (platform === 'darwin') app.dock?.setBadge(plan.dockText);
      if (platform === 'linux') app.setBadgeCount(plan.launcherCount);
      if ((platform === 'win32' || platform === 'darwin') && live) {
        if (plan.working) live.setProgressBar(2, { mode: 'indeterminate' });
        else live.setProgressBar(-1);
      }
    } catch (error) {
      // A mark on the icon is a courtesy: a platform that refuses it must not break the window.
      console.error(`[howlness] badge unavailable: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  return {
    set: (attention) => {
      last = attention;
      apply(false);
    },
    reapply: () => apply(true),
  };
}
