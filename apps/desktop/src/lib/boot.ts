import type { DesktopBridge, NotificationRef } from '@howlness/protocol';

export interface EngineInfo {
  port: number;
  token: string;
  dataDir?: string;
  version?: string;
  node?: string;
  controlPort?: number;
  browserError?: string;
}

let browserEngine: EngineInfo | null = null;
const BROWSER_ENGINE_KEY = 'howlness-browser-engine';

declare global {
  interface Window {
    /** The desktop shell's bridge (Electron preload). Absent in a plain browser. */
    howlness?: DesktopBridge;
    /** Tests can point the SPA at an engine without rebuilding it. */
    __HOWLNESS_ENGINE__?: { port: number; token: string };
  }
}

/** The desktop shell's bridge, or null in a plain browser (dev server, Playwright). */
export function desktop(): DesktopBridge | null {
  return typeof window !== 'undefined' && window.howlness ? window.howlness : null;
}

export function isDesktop(): boolean {
  return desktop() !== null;
}

/**
 * In the desktop shell the main process starts the engine and hands us its port
 * and token. In a plain browser (dev) the port/token come from Vite env vars.
 */
export async function engineInfo(): Promise<EngineInfo> {
  const bridge = desktop();
  if (bridge) {
    const info = await bridge.engineInfo();
    return {
      ...info,
      ...('controlPort' in info && typeof info.controlPort === 'number' ? { controlPort: info.controlPort } : {}),
      ...('browserError' in info && typeof info.browserError === 'string' ? { browserError: info.browserError } : {}),
    };
  }
  if (!browserEngine) {
    const fragment = new URLSearchParams(window.location.hash.slice(1)).get('howlness-engine');
    const saved = fragment ?? window.sessionStorage.getItem(BROWSER_ENGINE_KEY);
    if (saved) {
      const parsed: unknown = JSON.parse(saved);
      if (!parsed || typeof parsed !== 'object' || !('port' in parsed) || !('token' in parsed)
        || typeof parsed.port !== 'number' || typeof parsed.token !== 'string'
        || !Number.isInteger(parsed.port) || parsed.port < 1 || parsed.port > 65535 || !parsed.token) {
        throw new Error('Invalid browser connection information. Open the browser from howlness again.');
      }
      let controlPort: number | undefined;
      if ('controlPort' in parsed) {
        if (typeof parsed.controlPort !== 'number' || !Number.isInteger(parsed.controlPort)
          || parsed.controlPort < 1 || parsed.controlPort > 65535) {
          throw new Error('Invalid browser connection information. Open the browser from howlness again.');
        }
        controlPort = parsed.controlPort;
      }
      browserEngine = { port: parsed.port, token: parsed.token, ...(controlPort === undefined ? {} : { controlPort }) };
      if (fragment) {
        window.sessionStorage.setItem(BROWSER_ENGINE_KEY, saved);
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    }
  }
  if (browserEngine) return browserEngine;
  const injected = window.__HOWLNESS_ENGINE__;
  if (injected?.port) return { port: injected.port, token: injected.token };
  const env = import.meta.env as Record<string, string | undefined>;
  return {
    port: Number(env.VITE_ENGINE_PORT ?? 8787),
    token: env.VITE_ENGINE_TOKEN ?? 'dev-token',
  };
}

export interface NodeStatus {
  found: boolean;
  path: string | null;
  version: string | null;
  requirement: string;
  error: string | null;
}

/** The Node the shell runs the engine on (null in a plain browser). */
export async function nodeStatus(): Promise<NodeStatus | null> {
  const bridge = desktop();
  if (!bridge) return null;
  try {
    return await bridge.nodeStatus();
  } catch {
    return null;
  }
}

/** The shell reports a spawn failure here so the UI can explain it. */
export async function onEngineFailed(callback: (message: string) => void): Promise<void> {
  desktop()?.onEngineFailed(callback);
}

/** Fires when the shell (re)started the engine, e.g. from the tray. */
export async function onEngineReady(callback: () => void): Promise<void> {
  desktop()?.onEngineReady(callback);
}

/** The user clicked a desktop notification that named a session. */
export async function onNotificationClick(callback: (ref: NotificationRef) => void): Promise<void> {
  desktop()?.onNotificationClick(callback);
}
