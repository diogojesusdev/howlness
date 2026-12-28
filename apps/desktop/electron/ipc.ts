import { DesktopHeadless } from './headless.js';
import { BrowserWindow, Notification, app, dialog, ipcMain, shell, type IpcMainEvent, type IpcMainInvokeEvent } from 'electron';
import type { EngineSupervisor } from './engine.js';
import type { KeyStore } from './keys.js';
import type { UpdateManager } from './updates.js';
import { isAppUrl, isSafeExternalUrl, parseAttention, parseNotificationRef, type NodeStatus } from './logic.js';
import type { DesktopAttention } from '@howlness/protocol';
import { checkDeepSeekKey, checkOpenRouterKey } from '../src/lib/keyShape.js';

export interface IpcContext {
  supervisor: EngineSupervisor;
  keys: KeyStore;
  deepseekKeys: KeyStore;
  window: () => BrowserWindow | null;
  origins: string[];
  nodeStatus: () => NodeStatus;
  setAttention: (attention: DesktopAttention) => void;
  zoom: (action: 'in' | 'out' | 'reset') => void;
  showWindow: () => void;
  notificationsEnabled: boolean;
  browserUrl: (info: Awaited<ReturnType<EngineSupervisor['engineInfo']>>) => Promise<string>;
  browserControlPort: () => Promise<number>;
  updates: UpdateManager;
  quit: () => void;
}

/**
 * One handler per bridge method. A message from any page that is not the app's
 * own (a navigated-away frame, an embedded iframe) is refused.
 */
export function registerIpc(context: IpcContext): void {
  const trusted = (event: IpcMainEvent | IpcMainInvokeEvent): boolean => {
    const url = event.senderFrame?.url ?? '';
    return isAppUrl(url, context.origins);
  };
  const handle = (channel: string, run: (...args: unknown[]) => unknown) => {
    ipcMain.handle(channel, (event, ...args) => {
      if (!trusted(event)) throw new Error('refused: the request does not come from the app');
      return run(...args);
    });
  };
  const listen = (channel: string, run: (...args: unknown[]) => void) => {
    ipcMain.on(channel, (event, ...args) => {
      if (trusted(event)) run(...args);
    });
  };

  const shared = new DesktopHeadless({
    approve: async ({ title, detail }) => {
      const parent = context.window();
      if (!parent || parent.isDestroyed()) return false;
      const result = await dialog.showMessageBox(parent, {
        type: 'warning', message: title, detail, buttons: ['Cancel', 'Allow once'], cancelId: 0, defaultId: 0,
      });
      return result.response === 1;
    },
    progress: (event) => {
      const parent = context.window();
      if (parent && !parent.isDestroyed()) parent.webContents.send('howlness:headless-progress', event);
    },
  });
  app.on('before-quit', () => shared.stop());
  handle('howlness:headless-connect', (url) => shared.connect(url));
  handle('howlness:headless-sessions', () => shared.sessions());
  handle('howlness:headless-chat', (id) => shared.chat(id));
  handle('howlness:headless-request', (method, path, body) => shared.request(method, path, body));
  handle('howlness:headless-create', (backend, title) => shared.create(backend, title));
  handle('howlness:headless-folder', (id) => shared.folder(id));
  handle('howlness:headless-pick-folder', async (id) => {
    const parent = context.window();
    if (!parent || parent.isDestroyed()) return null;
    const result = await dialog.showOpenDialog(parent, {
      title: 'Choose a local folder for this shared session', properties: ['openDirectory'],
    });
    const picked = result.filePaths[0];
    return !result.canceled && picked ? shared.grantFolder(id, picked) : null;
  });
  handle('howlness:headless-clear-folder', (id) => shared.clearFolder(id));
  handle('howlness:headless-send', (id, text, options) => shared.send(id, text, options));
  handle('howlness:headless-upload', (name, mime, bytes, session) => shared.upload(name, mime, bytes, session));
  handle('howlness:headless-attachment', (id) => shared.attachment(id));
  handle('howlness:headless-approve', (id, approvalId, decision) => shared.approve(id, approvalId, decision));
  handle('howlness:headless-stop', () => shared.stop());

  handle('howlness:engine-info', async () => {
    const info = await context.supervisor.engineInfo();
    try {
      return { ...info, browserUrl: await context.browserUrl(info), controlPort: await context.browserControlPort() };
    } catch (error) {
      return { ...info, browserError: error instanceof Error ? error.message : String(error) };
    }
  });
  handle('howlness:node-status', () => context.nodeStatus());
  handle('howlness:update-status', () => context.updates.status());
  handle('howlness:apply-update', () => {
    // The launcher waits for this process to exit before it starts the pending version, so quit right after it is spawned.
    context.updates.apply();
    setTimeout(() => context.quit(), 100);
  });
  handle('howlness:restart-engine', async () => {
    await context.supervisor.boot();
  });
  listen('howlness:set-attention', (value) => {
    const attention = parseAttention(value);
    if (attention) context.setAttention(attention);
  });
  listen('howlness:zoom', (action) => {
    if (action === 'in' || action === 'out' || action === 'reset') context.zoom(action);
  });

  handle('howlness:set-api-key', (key) => {
    if (typeof key !== 'string') throw new Error('the key must be text');
    const shape = checkOpenRouterKey(key);
    if (!shape.ok) throw new Error(shape.reason);
    context.keys.write(shape.key);
  });

  handle('howlness:set-deepseek-key', (key) => {
    if (typeof key !== 'string') throw new Error('the key must be text');
    const shape = checkDeepSeekKey(key);
    if (!shape.ok) throw new Error(shape.reason);
    context.deepseekKeys.write(shape.key);
  });

  handle('howlness:pick-folder', async () => {
    const parent = context.window();
    const options = { title: 'Choose a folder', properties: ['openDirectory' as const] };
    const result = parent ? await dialog.showOpenDialog(parent, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : (result.filePaths[0] ?? null);
  });

  handle('howlness:open-external', async (url) => {
    if (typeof url !== 'string' || !isSafeExternalUrl(url)) throw new Error('only http, https and mailto links can be opened');
    await shell.openExternal(url);
  });

  handle('howlness:notify', (title, body, ref) => {
    if (!context.notificationsEnabled || typeof title !== 'string' || typeof body !== 'string' || !Notification.isSupported()) return;
    const target = parseNotificationRef(ref);
    const notification = new Notification({ title, body });
    notification.on('click', () => {
      context.showWindow();
      // A plain `focus()` does not pull the window over another app's; on Windows only `app.focus` does.
      if (process.platform === 'win32') app.focus({ steal: true });
      if (target) context.window()?.webContents.send('howlness:notification-clicked', target);
    });
    notification.show();
  });
  // The page's own way out of a window that came up wrong (F5, Ctrl+R, the top bar's button). The dev shell's
  // preload watcher sends the same channel name to reload after rebuilding, through the `on` listener in main.ts.
  handle('howlness:reload-window', () => {
    context.window()?.webContents.reloadIgnoringCache();
  });
}
