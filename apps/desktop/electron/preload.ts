/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge, DesktopUpdateStatus, NotificationRef } from '@howlness/protocol';

/** The only door between the page and the shell. Every method maps to one ipcMain handler in ipc.ts. */
const bridge: DesktopBridge = {
  engineInfo: () => ipcRenderer.invoke('howlness:engine-info'),
  nodeStatus: () => ipcRenderer.invoke('howlness:node-status'),
  restartEngine: () => ipcRenderer.invoke('howlness:restart-engine'),
  setCounts: (waiting, running) => ipcRenderer.send('howlness:set-counts', waiting, running),
  setApiKey: (key) => ipcRenderer.invoke('howlness:set-api-key', key),
  setDeepSeekKey: (key) => ipcRenderer.invoke('howlness:set-deepseek-key', key),
  pickFolder: () => ipcRenderer.invoke('howlness:pick-folder'),
  openExternal: (url) => ipcRenderer.invoke('howlness:open-external', url),
  notify: (title, body, ref) => ipcRenderer.invoke('howlness:notify', title, body, ref ?? null),
  onNotificationClick: (callback) => {
    const listener = (_event: unknown, ref: NotificationRef) => callback(ref);
    ipcRenderer.on('howlness:notification-clicked', listener);
    return () => ipcRenderer.removeListener('howlness:notification-clicked', listener);
  },
  reload: () => ipcRenderer.invoke('howlness:reload-window'),
  zoom: (action) => ipcRenderer.send('howlness:zoom', action),
  onEngineReady: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('howlness:engine-ready', listener);
    return () => ipcRenderer.removeListener('howlness:engine-ready', listener);
  },
  onEngineFailed: (callback) => {
    const listener = (_event: unknown, message: string) => callback(String(message));
    ipcRenderer.on('howlness:engine-failed', listener);
    return () => ipcRenderer.removeListener('howlness:engine-failed', listener);
  },
  updateStatus: () => ipcRenderer.invoke('howlness:update-status'),
  applyUpdate: () => ipcRenderer.invoke('howlness:apply-update'),
  onUpdateStatus: (callback) => {
    const listener = (_event: unknown, status: DesktopUpdateStatus) => callback(status);
    ipcRenderer.on('howlness:update-status', listener);
    return () => ipcRenderer.removeListener('howlness:update-status', listener);
  },
};

contextBridge.exposeInMainWorld('howlness', bridge);
ipcRenderer.on('howlness:view-changed', () => window.dispatchEvent(new Event('howlness:view-changed')));
