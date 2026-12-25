import { store } from './store.svelte';

/**
 * Which shared server session the Workspace's main pane shows. It is kept apart from the local workspace selection
 * (store.scopeId and sessionId): the local page stays mounted under it, so moving to a shared session and back keeps
 * both places. Any local navigation (store.navEpoch) ends it, and going to Settings or another tab does not.
 */
class SharedView {
  /** The navigation epoch (store.navEpoch) at which the shared session was opened. */
  #epoch = $state(-1);
  sessionId = $state<string | null>(null);

  /** The shared conversation is what the Workspace's main pane shows. */
  get active(): boolean {
    return this.sessionId !== null && this.#epoch === store.navEpoch;
  }

  /** The shared session the rail marks as open (only while active). */
  get activeId(): string | null {
    return this.active ? this.sessionId : null;
  }

  open(id: string): void {
    this.sessionId = id;
    this.#epoch = store.navEpoch;
  }

  clear(): void {
    this.sessionId = null;
    this.#epoch = -1;
  }
}

export const sharedView = new SharedView();
