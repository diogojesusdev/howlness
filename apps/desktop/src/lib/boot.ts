export interface EngineInfo {
  port: number;
  token: string;
  dataDir?: string;
  version?: string;
  node?: string;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: unknown;
    /** Tests can point the SPA at an engine without rebuilding it. */
    __HOWLNESS_ENGINE__?: { port: number; token: string };
  }
}

/**
 * In the Tauri shell the Rust side starts the engine and hands us its port and
 * token. In a plain browser (dev) the port/token come from Vite env vars.
 */
export async function engineInfo(): Promise<EngineInfo> {
  if (typeof window !== 'undefined' && window.__TAURI_INTERNALS__) {
    const { invoke } = await import('@tauri-apps/api/core');
    const info = await invoke<{ port: number; token: string; dataDir: string; version: string; node: string }>('engine_info');
    return info;
  }
  const injected = window.__HOWLNESS_ENGINE__;
  if (injected?.port) return { port: injected.port, token: injected.token };
  const env = import.meta.env as Record<string, string | undefined>;
  return {
    port: Number(env.VITE_ENGINE_PORT ?? 8787),
    token: env.VITE_ENGINE_TOKEN ?? 'dev-token',
  };
}

export async function isTauri(): Promise<boolean> {
  return typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__;
}

export interface NodeStatus {
  found: boolean;
  path: string | null;
  version: string | null;
  requirement: string;
  error: string | null;
}

/** What the Rust shell found on this machine (null in a plain browser). */
export async function nodeStatus(): Promise<NodeStatus | null> {
  if (!(await isTauri())) return null;
  try {
    const { invoke } = await import('@tauri-apps/api/core');
    return await invoke<NodeStatus>('node_status');
  } catch {
    return null;
  }
}

/** The shell reports a spawn failure here so the UI can explain it. */
export async function onEngineFailed(callback: (message: string) => void): Promise<void> {
  if (!(await isTauri())) return;
  try {
    const { listen } = await import('@tauri-apps/api/event');
    await listen<string>('engine-failed', (event) => callback(String(event.payload)));
  } catch {
    // listener is best effort
  }
}

/** Fires when the shell (re)started the engine, e.g. from the tray. */
export async function onEngineReady(callback: () => void): Promise<void> {
  if (!(await isTauri())) return;
  try {
    const { listen } = await import('@tauri-apps/api/event');
    await listen('engine-ready', () => callback());
  } catch {
    // listener is best effort
  }
}
