import { store } from '../store.svelte';

/**
 * The one timer behind everything the change panel keeps fresh. Each part says how often it needs a look; the timer asks the
 * ones that are due, and never one whose last look is still out. What the engine pushes (`openspec.changed`) comes on top.
 */
interface Watcher { everyMs: number; run: () => Promise<unknown>; at: number; busy: boolean }

const TICK_MS = 5_000;
const watchers = new Set<Watcher>();
let timer: ReturnType<typeof setInterval> | null = null;

function tick(): void {
  if (document.hidden || store.tab !== 'workspace') return;
  const now = Date.now();
  for (const watcher of watchers) {
    if (watcher.busy || now - watcher.at < watcher.everyMs) continue;
    watcher.busy = true;
    watcher.at = now;
    void watcher.run().catch(() => undefined).finally(() => { watcher.busy = false; });
  }
}

export function keepFresh(everyMs: number, run: () => Promise<unknown>): () => void {
  const watcher: Watcher = { everyMs, run, at: Date.now(), busy: false };
  watchers.add(watcher);
  timer ??= setInterval(tick, TICK_MS);
  return () => {
    watchers.delete(watcher);
    if (watchers.size === 0 && timer) {
      clearInterval(timer);
      timer = null;
    }
  };
}
