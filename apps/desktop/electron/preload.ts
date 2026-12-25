/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from 'electron';
import type { DesktopBridge, DesktopHeadlessProgress, DesktopUpdateStatus, NotificationRef } from '@howlness/protocol';

/** The only door between the page and the shell. Every method maps to one ipcMain handler in ipc.ts. */
const bridge: DesktopBridge = {
  headless: {
    connect: (url) => ipcRenderer.invoke('howlness:headless-connect', url),
    sessions: () => ipcRenderer.invoke('howlness:headless-sessions'),
    chat: (id) => ipcRenderer.invoke('howlness:headless-chat', id),
    request: (method, path, body) => ipcRenderer.invoke('howlness:headless-request', method, path, body),
    create: (backend, title) => ipcRenderer.invoke('howlness:headless-create', backend, title),
    folder: (id) => ipcRenderer.invoke('howlness:headless-folder', id),
    pickFolder: (id) => ipcRenderer.invoke('howlness:headless-pick-folder', id),
    clearFolder: (id) => ipcRenderer.invoke('howlness:headless-clear-folder', id),
    send: (id, text, options) => ipcRenderer.invoke('howlness:headless-send', id, text, options),
    upload: (name, mime, bytes, sessionId) => ipcRenderer.invoke('howlness:headless-upload', name, mime, bytes, sessionId),
    attachment: (id) => ipcRenderer.invoke('howlness:headless-attachment', id),
    approve: (id, approvalId, decision) => ipcRenderer.invoke('howlness:headless-approve', id, approvalId, decision),
    stop: () => ipcRenderer.invoke('howlness:headless-stop'),
    onProgress: (callback) => {
      const listener = (_event: unknown, progress: DesktopHeadlessProgress) => callback(progress);
      ipcRenderer.on('howlness:headless-progress', listener);
      return () => ipcRenderer.removeListener('howlness:headless-progress', listener);
    },
  },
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
