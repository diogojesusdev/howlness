import { progressView } from './openspec/progress.svelte';
import type { InternalTarget } from './internalLinks';
import { store } from './store.svelte';

/** Takes the user to a file, session or OpenSpec change a message pointed at. */
export function openInternal(target: InternalTarget): void {
  store.tab = 'workspace';
  if (target.kind === 'file') {
    store.pendingFile = { path: target.path, from: target.from, to: target.to };
    store.scopeView = 'artifacts';
    return;
  }
  if (target.kind === 'session') {
    if (!store.session(target.id)) {
      store.toast('error', 'That session no longer exists.');
      return;
    }
    store.scopeView = 'sessions';
    void store.selectSession(target.id);
    return;
  }
  if (!store.scopeId) return;
  progressView.choose(store.scopeId, target.id);
  store.scopeView = 'sessions';
}
