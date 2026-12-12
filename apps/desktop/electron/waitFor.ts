import type { EventEmitter } from 'node:events';

/**
 * Test support for the Electron suites (`engine.test.ts`, `check-boot.test.ts`). Each of their cases boots a real
 * child process, so a wait is many seconds on a busy machine and every wait needs a deadline that is generous and a
 * failure that says what it waited for — not a 3-second poll loop that reports "timed out waiting for the condition"
 * whichever of the two engines it was. The app itself never imports this.
 */

/** How long a test waits for a child process to boot, print a line or die before calling it broken. */
export const PROCESS_TIMEOUT_MS = 60_000;

export interface WaitOptions {
  /** What is being waited for, in the failure message ("the failed event of an engine that exits"). */
  what: string;
  timeoutMs?: number;
}

/** Polls `predicate` until it holds, or fails saying what never happened. */
export async function waitFor(predicate: () => boolean, { what, timeoutMs = PROCESS_TIMEOUT_MS }: WaitOptions): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`timed out after ${timeoutMs} ms waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** Resolves with the next `event` of the emitter, or fails saying which event never arrived. */
export function waitForEvent<T>(emitter: EventEmitter, event: string, { what, timeoutMs = PROCESS_TIMEOUT_MS }: WaitOptions): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      emitter.off(event, listener);
      reject(new Error(`timed out after ${timeoutMs} ms waiting for ${what}`));
    }, timeoutMs);
    const listener = (value: T) => {
      clearTimeout(timer);
      resolve(value);
    };
    emitter.once(event, listener);
  });
}
