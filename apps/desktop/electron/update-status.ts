import path from 'node:path';
import type { DesktopUpdateStatus } from '@howlness/protocol';

/**
 * What the shell knows about updates comes from the launcher's state.json (packages/launcher/lib/state.mjs): the launcher
 * downloads and boot-checks a new version in the background and records it as `pending`; the shell only reports it and
 * restarts through the launcher. In a checkout or the NSIS build there is no launcher and nothing is managed.
 */
export const NOT_MANAGED: DesktopUpdateStatus = { managed: false, current: null, pending: null, heldBack: null, lastError: null, launcherOutdated: null };

const text = (value: unknown): string | null => (typeof value === 'string' && value.trim() ? value.trim() : null);

export function parseUpdateStatus(json: string | null): DesktopUpdateStatus {
  let state: Record<string, unknown> = {};
  try {
    const parsed: unknown = json ? JSON.parse(json) : null;
    if (parsed && typeof parsed === 'object') state = parsed as Record<string, unknown>;
  } catch {
    // an unreadable file is the same as no news
  }
  const pending = text(state.pending);
  const current = text(state.active);
  return {
    managed: true,
    current,
    // A pending version equal to the running one is not news.
    pending: pending && pending !== current ? pending : null,
    heldBack: text(state.heldBack),
    lastError: text(state.lastError),
    launcherOutdated: text(state.launcherOutdated),
  };
}

export interface LauncherEnv {
  home: string;
  launcher: string;
  node: string;
}

/** The launcher passes these three when it starts the app; without them the app was not started by it. */
export function launcherFromEnv(env: NodeJS.ProcessEnv): LauncherEnv | null {
  const home = env.HOWLNESS_HOME?.trim();
  const launcher = env.HOWLNESS_LAUNCHER?.trim();
  const node = env.HOWLNESS_NODE_PATH?.trim();
  return home && launcher && node ? { home, launcher, node } : null;
}

export const statePathOf = (home: string): string => path.join(home, 'state.json');

/** The arguments that make the launcher wait for this process to exit, then apply the pending version and start it. */
export function applyArgs(launcher: string, pid: number): string[] {
  return [launcher, 'start', `--after=${pid}`];
}

export function sameStatus(a: DesktopUpdateStatus, b: DesktopUpdateStatus): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
