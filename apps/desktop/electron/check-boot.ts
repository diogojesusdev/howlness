import { EngineSupervisor } from './engine.js';
import type { LaunchSpec } from './logic.js';

/** `electron <appDir> --check-boot`: the launcher runs this on a downloaded version before it may become active. */
export const CHECK_BOOT_FLAG = '--check-boot';
export const CHECK_BOOT_TIMEOUT_MS = 45_000;

export interface CheckBootResult {
  ok: boolean;
  message: string;
}

/** Starts the engine once and waits for its READY line. Never throws; the supervisor stops the engine afterwards. */
export async function checkBoot(launch: () => LaunchSpec, readyTimeoutMs = CHECK_BOOT_TIMEOUT_MS): Promise<CheckBootResult> {
  const supervisor = new EngineSupervisor({ launch, readyTimeoutMs, log: () => undefined });
  try {
    const info = await supervisor.boot();
    return { ok: true, message: `engine ready (version ${info.version || 'unknown'})` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : String(error) };
  } finally {
    supervisor.stop();
  }
}
